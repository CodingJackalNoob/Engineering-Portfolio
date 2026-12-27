import { randomUUID } from 'node:crypto';
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getAdminSession, isSameOrigin } from '../../../lib/admin/auth';
import { createCmsClient, triggerCmsDeployment, writeCmsActivity } from '../../../lib/cms/server';
import { MAX_MEDIA_UPLOAD_BYTES, processImageUpload } from '../../../lib/cms/media-processing';
import {
  getMediaStoragePaths, MEDIA_COLUMNS, PRIVATE_BUCKET, PUBLIC_BUCKET, publishMedia, storeVariants, withPreviews,
  type CmsMediaRecord,
} from '../../../lib/cms/media-storage';

export const prerender = false;

const LIBRARY_LIMIT = 1000;
const idListSchema = z.array(z.uuid()).min(1).max(100);
const MEDIA_MIGRATIONS_REQUIRED = 'The media database is not installed. Apply the SQL files in supabase/migrations/ to the configured Supabase project.';

function isMissingTable(error: { code?: string; message?: string }, table: string) {
  return (error.code === 'PGRST205' || error.code === '42P01') && error.message?.includes(table);
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store' },
  });

async function authorize(request: Request, cookies: Parameters<typeof getAdminSession>[1]) {
  const session = await getAdminSession(request, cookies);
  if (!session.ok) return { ok: false as const, response: json({ error: 'Admin authorization is required.' }, session.status) };
  const client = createCmsClient();
  if (!client) return { ok: false as const, response: json({ error: 'CMS database access is not configured.' }, 503) };
  return { ok: true as const, session, client };
}

async function respondWithItem(
  client: NonNullable<ReturnType<typeof createCmsClient>>,
  record: CmsMediaRecord,
  extra: Record<string, unknown> = {},
  status = 200,
) {
  try {
    const [item] = await withPreviews(client, [record]);
    return json({ item, ...extra }, status);
  } catch (error) {
    // The change itself is saved, so report success without a preview rather than inviting a second attempt.
    console.error('Media preview URL creation failed:', error instanceof Error ? error.message : 'unknown error');
    return json({ item: { ...record, thumb: null, url: null }, ...extra }, status);
  }
}

function isValidText(value: FormDataEntryValue | null, maxLength: number) {
  return typeof value === 'string' && value.length <= maxLength ? value.trim() : null;
}

export const GET: APIRoute = async ({ request, cookies }) => {
  const owner = await authorize(request, cookies);
  if (!owner.ok) return owner.response;

  // One request carries everything the dashboard needs; it searches and filters on its own from there.
  const [media, assignments, content] = await Promise.all([
    owner.client.from('cms_media').select(MEDIA_COLUMNS).order('created_at', { ascending: false }).limit(LIBRARY_LIMIT),
    owner.client.from('cms_media_assignments').select('media_id,owner_type,owner_id,field_key').order('owner_type').limit(1000),
    owner.client.from('cms_content').select('id,content_type,slug,publication_state,title:data->>title').order('updated_at', { ascending: false }),
  ]);
  if (media.error) {
    console.error('CMS media query failed:', media.error.message);
    return json({ error: isMissingTable(media.error, 'cms_media') ? MEDIA_MIGRATIONS_REQUIRED : 'Could not load media records.' }, 503);
  }
  if (content.error) {
    console.error('CMS content titles query failed:', content.error.message);
    return json({ error: 'Could not load your projects and articles.' }, 503);
  }
  let warning = media.data.length === LIBRARY_LIMIT ? `Showing the newest ${LIBRARY_LIMIT} images. Delete some to see older ones.` : undefined;
  if (assignments.error && isMissingTable(assignments.error, 'cms_media_assignments')) {
    console.error('CMS media assignment table is missing:', assignments.error.message);
    warning = 'Uploads work, but placing images on pages needs the latest Supabase migration.';
  } else if (assignments.error) {
    console.error('CMS media usage query failed:', assignments.error.message);
    return json({ error: 'Could not load media usage information. Verify that the media assignment migration is applied.' }, 503);
  }

  try {
    const items = await withPreviews(owner.client, media.data as CmsMediaRecord[]);
    return json({
      items: items.map((item) => ({ ...item, uses: (assignments.data ?? []).filter((use) => use.media_id === item.id) })),
      content: content.data,
      warning,
    });
  } catch (error) {
    console.error('CMS media preview generation failed:', error instanceof Error ? error.message : 'unknown error');
    return json({ error: 'Could not create media previews.' }, 503);
  }
};

export const POST: APIRoute = async ({ request, cookies }) => {
  if (!isSameOrigin(request, new URL(request.url).origin)) return json({ error: 'Request origin could not be verified.' }, 403);
  const owner = await authorize(request, cookies);
  if (!owner.ok) return owner.response;

  const contentLength = Number(request.headers.get('content-length') ?? 0);
  if (contentLength > MAX_MEDIA_UPLOAD_BYTES + 64_000) return json({ error: 'Image exceeds the 12 MB upload limit.' }, 413);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json({ error: 'Upload must use a valid multipart form.' }, 400);
  }
  const file = form.get('file');
  if (!(file instanceof File)) return json({ error: 'Choose an image file to upload.' }, 400);

  const alt = isValidText(form.get('alt'), 500);
  const caption = isValidText(form.get('caption'), 1000);
  const folder = isValidText(form.get('folder'), 80);
  if (alt === null || caption === null || folder === null) {
    return json({ error: 'Alt text, caption, or folder name exceeds its allowed length.' }, 400);
  }

  let processed;
  try {
    processed = await processImageUpload(file);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : 'The image could not be decoded or optimized.' }, 400);
  }

  const publish = form.get('publish') === 'true';
  const name = file.name.slice(0, 240) || 'portfolio-image';
  const sizeBytes = processed.variants[Object.keys(processed.variants).at(-1)!].byteLength;

  // The same file always converts to the same name, dimensions and byte count.
  const { data: existing, error: existingError } = await owner.client.from('cms_media').select(MEDIA_COLUMNS)
    .eq('original_name', name).eq('size_bytes', sizeBytes).eq('width', processed.width).eq('height', processed.height)
    .order('bucket', { ascending: false }).limit(1);
  if (existingError) console.error('CMS media duplicate check failed:', existingError.message);
  if (existing?.length) {
    let record = existing[0] as CmsMediaRecord;
    if (publish && record.bucket !== PUBLIC_BUCKET) {
      const { published, failed } = await publishMedia(owner.client, [record]);
      if (failed.length) return json({ error: `This image is already in the library, but it could not be published: ${failed[0].reason}.` }, 503);
      record = published[0];
    }
    return respondWithItem(owner.client, record, { duplicate: true });
  }

  const id = randomUUID();
  const bucket = publish ? PUBLIC_BUCKET : PRIVATE_BUCKET;
  let paths;
  try {
    paths = await storeVariants(owner.client, bucket, id, processed.variants);
  } catch (error) {
    console.error('Supabase media upload failed:', error instanceof Error ? error.message : 'unknown error');
    return json({ error: 'Could not store the image. Verify the media storage migration.' }, 503);
  }

  const { data: item, error: insertError } = await owner.client.from('cms_media').insert({
    id,
    bucket,
    storage_path: Object.values(paths).at(-1)!,
    original_name: name,
    content_type: 'image/webp',
    size_bytes: sizeBytes,
    alt,
    caption,
    folder: folder || 'uncategorized',
    width: processed.width,
    height: processed.height,
    variants: paths,
    created_by: owner.session.user.id,
  }).select(MEDIA_COLUMNS).single();
  if (insertError) {
    const { error: cleanupError } = await owner.client.storage.from(bucket).remove(Object.values(paths));
    if (cleanupError) console.error('Failed to clean up image upload after metadata error:', cleanupError.message);
    console.error('CMS media metadata insert failed:', insertError.message);
    return json({ error: isMissingTable(insertError, 'cms_media') ? MEDIA_MIGRATIONS_REQUIRED : 'Could not save image metadata.' }, 503);
  }

  await writeCmsActivity(owner.client, {
    actorId: owner.session.user.id,
    action: 'uploaded_media',
    details: { mediaId: item.id, name: item.original_name },
  });
  return respondWithItem(owner.client, item as CmsMediaRecord, {}, 201);
};

export const PUT: APIRoute = async ({ request, cookies }) => {
  if (!isSameOrigin(request, new URL(request.url).origin)) return json({ error: 'Request origin could not be verified.' }, 403);
  const owner = await authorize(request, cookies);
  if (!owner.ok) return owner.response;
  const contentLength = Number(request.headers.get('content-length') ?? 0);
  if (contentLength > MAX_MEDIA_UPLOAD_BYTES + 64_000) return json({ error: 'Image exceeds the 12 MB upload limit.' }, 413);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json({ error: 'Replacement upload must use a valid multipart form.' }, 400);
  }
  const id = form.get('id');
  const file = form.get('file');
  if (typeof id !== 'string' || !(file instanceof File)) return json({ error: 'A media ID and replacement image are required.' }, 400);

  const { data: current, error: lookupError } = await owner.client.from('cms_media')
    .select(MEDIA_COLUMNS)
    .eq('id', id)
    .maybeSingle();
  if (lookupError) {
    console.error('CMS media replacement lookup failed:', lookupError.message);
    return json({ error: 'Could not load the media record.' }, 503);
  }
  if (!current) return json({ error: 'The media record no longer exists.' }, 404);

  let processed;
  try {
    processed = await processImageUpload(file);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : 'The image could not be decoded or optimized.' }, 400);
  }

  const prefix = `${id}/${randomUUID()}`;
  let paths;
  try {
    paths = await storeVariants(owner.client, current.bucket, prefix, processed.variants);
  } catch (error) {
    console.error('Supabase media replacement upload failed:', error instanceof Error ? error.message : 'unknown error');
    return json({ error: 'Could not store the replacement image.' }, 503);
  }
  const previousPaths = getMediaStoragePaths(current).map(([, storagePath]) => storagePath);
  const storagePath = Object.values(paths).at(-1)!;
  const largestVariant = Object.keys(processed.variants).at(-1)!;
  const { data: item, error: updateError } = await owner.client.from('cms_media')
    .update({
      storage_path: storagePath,
      variants: paths,
      width: processed.width,
      height: processed.height,
      size_bytes: processed.variants[largestVariant].byteLength,
      original_name: file.name.slice(0, 240) || current.original_name,
      updated_at: new Date().toISOString(),
    })
    .eq('id', current.id)
    .select(MEDIA_COLUMNS)
    .single();
  if (updateError) {
    const { error: cleanupError } = await owner.client.storage.from(current.bucket).remove(Object.values(paths));
    if (cleanupError) console.error('Failed to clean up replacement image after metadata error:', cleanupError.message);
    console.error('CMS media replacement metadata update failed:', updateError.message);
    return json({ error: 'Could not update the media record.' }, 503);
  }

  if (current.bucket !== PUBLIC_BUCKET) {
    const { error: oldFileError } = await owner.client.storage.from(current.bucket).remove(previousPaths);
    if (oldFileError) console.error('Superseded private media variants could not be removed:', oldFileError.message);
  } else {
    // Keep the old public objects available to pages served from the previous deployment or CDN cache.
    console.info('Superseded public media variants retained to prevent stale page references from breaking.');
  }
  // Public pages only show images through an assignment, so an unassigned image needs no rebuild.
  const { data: uses, error: usesError } = await owner.client.from('cms_media_assignments').select('id').eq('media_id', item.id).limit(1);
  const live = item.bucket === PUBLIC_BUCKET && Boolean(usesError || uses?.length);
  await writeCmsActivity(owner.client, { actorId: owner.session.user.id, action: 'replaced_media', details: { mediaId: item.id, live } });
  const warning = live && !await triggerCmsDeployment()
    ? 'The image was replaced, but the public site rebuild could not be started.'
    : undefined;
  return respondWithItem(owner.client, item as CmsMediaRecord, { warning });
};

const patchSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('update'),
    id: z.uuid(),
    alt: z.string().trim().max(500),
    caption: z.string().trim().max(1000),
    folder: z.string().trim().max(80),
    originalName: z.string().trim().min(1).max(240).regex(/^[^\u0000-\u001f\u007f/\\]+$/),
  }),
  z.object({ action: z.literal('publish'), ids: idListSchema }),
]);

export const PATCH: APIRoute = async ({ request, cookies }) => {
  if (!isSameOrigin(request, new URL(request.url).origin)) return json({ error: 'Request origin could not be verified.' }, 403);
  const owner = await authorize(request, cookies);
  if (!owner.ok) return owner.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Request body must be valid JSON.' }, 400);
  }
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return json({ error: parsed.error.issues.some((issue) => issue.path[0] === 'originalName')
      ? 'Enter a name up to 240 characters without slashes.'
      : 'The image details are invalid.' }, 400);
  }
  const input = parsed.data;

  if (input.action === 'update') {
    const { data: item, error } = await owner.client.from('cms_media')
      .update({ alt: input.alt, caption: input.caption, folder: input.folder || 'uncategorized', original_name: input.originalName, updated_at: new Date().toISOString() })
      .eq('id', input.id)
      .select(MEDIA_COLUMNS)
      .maybeSingle();
    if (error) {
      console.error('CMS media update failed:', error.message);
      return json({ error: 'Could not update the image details.' }, 503);
    }
    if (!item) return json({ error: 'This image is no longer in the library.' }, 404);
    await writeCmsActivity(owner.client, { actorId: owner.session.user.id, action: 'updated_media', details: { mediaId: item.id } });
    return respondWithItem(owner.client, item as CmsMediaRecord);
  }

  const { data: records, error: lookupError } = await owner.client.from('cms_media').select(MEDIA_COLUMNS).in('id', input.ids);
  if (lookupError) {
    console.error('CMS media lookup failed:', lookupError.message);
    return json({ error: 'Could not load the selected images.' }, 503);
  }
  const { published, failed } = await publishMedia(owner.client, records as CmsMediaRecord[]);
  if (published.length) {
    await writeCmsActivity(owner.client, { actorId: owner.session.user.id, action: 'published_media', details: { mediaIds: published.map((item) => item.id) } });
  }
  return json({ items: await withPreviews(owner.client, published), failed });
};

export const DELETE: APIRoute = async ({ request, cookies }) => {
  if (!isSameOrigin(request, new URL(request.url).origin)) return json({ error: 'Request origin could not be verified.' }, 403);
  const owner = await authorize(request, cookies);
  if (!owner.ok) return owner.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Request body must be valid JSON.' }, 400);
  }
  const input = z.object({ ids: idListSchema }).safeParse(body);
  if (!input.success) return json({ error: 'Choose between 1 and 100 images to delete at a time.' }, 400);
  const ids = [...new Set(input.data.ids)];

  const [media, assignments, content, settings] = await Promise.all([
    owner.client.from('cms_media').select(MEDIA_COLUMNS).in('id', ids),
    owner.client.from('cms_media_assignments').select('media_id').in('media_id', ids),
    owner.client.from('cms_content').select('data,body'),
    owner.client.from('cms_settings').select('value'),
  ]);
  const checkError = media.error ?? assignments.error ?? content.error ?? settings.error;
  if (checkError || !media.data || !assignments.data || !content.data || !settings.data) {
    console.error('CMS media usage check failed:', checkError?.message);
    return json({ error: 'Could not check whether these images are in use, so nothing was deleted.' }, 503);
  }

  const assigned = new Set(assignments.data.map((assignment) => assignment.media_id));
  const written = [
    ...content.data.map((record) => `${JSON.stringify(record.data)}\n${record.body}`),
    ...settings.data.map((record) => JSON.stringify(record.value)),
  ].join('\n');
  const skipped: Array<{ id: string; reason: string }> = [];
  const removable = (media.data as CmsMediaRecord[]).filter((item) => {
    // Storage paths start with the image's id, so this catches public URLs and cms-media: links alike.
    const reason = assigned.has(item.id) ? 'placed on the site' : written.includes(item.id) || written.includes(item.storage_path) ? 'linked from a page or article' : null;
    if (reason) skipped.push({ id: item.id, reason });
    return !reason;
  });

  let removed = removable;
  if (removable.length) {
    const { error } = await owner.client.from('cms_media').delete().in('id', removable.map((item) => item.id));
    if (error?.code === '23503') {
      // Something was placed while this ran. Go one at a time so the rest still go.
      const results = await Promise.all(removable.map(async (item) => ({ item, error: (await owner.client.from('cms_media').delete().eq('id', item.id)).error })));
      removed = results.filter((result) => !result.error).map(({ item }) => item);
      for (const result of results) if (result.error) skipped.push({ id: result.item.id, reason: 'placed on the site' });
    } else if (error) {
      console.error('CMS media delete failed:', error.message);
      return json({ error: 'Could not delete these images.' }, 503);
    }
  }

  let warning: string | undefined;
  for (const bucket of [PRIVATE_BUCKET, PUBLIC_BUCKET]) {
    const paths = removed.filter((item) => item.bucket === bucket).flatMap((item) => getMediaStoragePaths(item).map(([, storagePath]) => storagePath));
    if (!paths.length) continue;
    const { error } = await owner.client.storage.from(bucket).remove(paths);
    if (error) {
      console.error('Media file cleanup failed after deletion:', error.message);
      warning = 'The images were removed from the library, but some of their files are still in storage.';
    }
  }
  if (removed.length) {
    await writeCmsActivity(owner.client, { actorId: owner.session.user.id, action: 'deleted_media', details: { mediaIds: removed.map((item) => item.id) } });
  }
  // Ids that were already gone count as deleted, so the dashboard drops them too.
  const kept = new Set(skipped.map((item) => item.id));
  return json({ deleted: ids.filter((id) => !kept.has(id)), skipped, warning });
};
