import type { APIRoute } from 'astro';
import { getAdminSession, isSameOrigin } from '../../../lib/admin/auth';
import { createCmsClient, triggerCmsDeployment, writeCmsActivity } from '../../../lib/cms/server';
import { z } from 'zod';
import { mediaAssignmentGroupSchema, MAX_MEDIA_PER_FIELD } from '../../../lib/cms/media';
import { findMediaSlot } from '../../../lib/cms/media-slots';
import { MEDIA_COLUMNS, publishMediaByIds, withPreviews, type CmsMediaRecord } from '../../../lib/cms/media-storage';

export const prerender = false;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store' },
  });

const isMissingAssignmentTable = (error: { code?: string; message?: string }) =>
  (error.code === 'PGRST205' || error.code === '42P01') && error.message?.includes('cms_media_assignments');

async function authorize(request: Request, cookies: Parameters<typeof getAdminSession>[1]) {
  const session = await getAdminSession(request, cookies);
  if (!session.ok) return { ok: false as const, response: json({ error: 'Admin authorization is required.' }, session.status) };
  const client = createCmsClient();
  if (!client) return { ok: false as const, response: json({ error: 'CMS database access is not configured.' }, 503) };
  return { ok: true as const, session, client };
}

async function loadAssignments(
  client: NonNullable<ReturnType<typeof createCmsClient>>,
  filters: { ownerType?: string; ownerId?: string; fieldKey?: string },
) {
  let query = client.from('cms_media_assignments')
    .select('id,owner_type,owner_id,field_key,media_id,position,alt,caption,focal_x,focal_y,display_settings,created_at,updated_at')
    .order('position');
  if (filters.ownerType) query = query.eq('owner_type', filters.ownerType);
  if (filters.ownerId) query = query.eq('owner_id', filters.ownerId);
  if (filters.fieldKey) query = query.eq('field_key', filters.fieldKey);
  const { data: assignments, error } = await query.limit(500);
  if (error) throw Object.assign(new Error(`Could not load media assignments: ${error.message}`), { code: error.code });
  const ids = [...new Set((assignments ?? []).map((assignment) => assignment.media_id))];
  if (!ids.length) return [];

  const { data: mediaItems, error: mediaError } = await client.from('cms_media').select(MEDIA_COLUMNS).in('id', ids);
  if (mediaError) throw new Error(`Could not load assigned media records: ${mediaError.message}`);
  const mediaById = new Map((await withPreviews(client, mediaItems as CmsMediaRecord[])).map((item) => [item.id, item]));
  return assignments.map((assignment) => ({ ...assignment, media: mediaById.get(assignment.media_id) }));
}

export const GET: APIRoute = async ({ request, cookies, url }) => {
  const owner = await authorize(request, cookies);
  if (!owner.ok) return owner.response;
  try {
    const items = await loadAssignments(owner.client, {
      ownerType: url.searchParams.get('ownerType') ?? undefined,
      ownerId: url.searchParams.get('ownerId') ?? undefined,
      fieldKey: url.searchParams.get('fieldKey') ?? undefined,
    });
    return json({ items });
  } catch (error) {
    console.error('CMS media assignment query failed:', error instanceof Error ? error.message : 'unknown error');
    return json({ error: error instanceof Error && isMissingAssignmentTable(error as Error & { code?: string; message?: string })
      ? 'Media assignments are not installed. Apply the latest SQL migration in supabase/migrations/.'
      : 'Could not load media assignments.' }, 503);
  }
};

type Owner = Extract<Awaited<ReturnType<typeof authorize>>, { ok: true }>;
type AssignmentGroup = z.infer<typeof mediaAssignmentGroupSchema>;

async function readBody(request: Request) {
  if (Number(request.headers.get('content-length') ?? 0) > 128_000) return { error: json({ error: 'Too many image details to save at once.' }, 413) };
  try {
    return { body: await request.json() as unknown };
  } catch {
    return { error: json({ error: 'Request body must be valid JSON.' }, 400) };
  }
}

/** Replaces everything in one field, publishing images that are about to appear on the live site. */
async function saveGroup(owner: Owner, group: AssignmentGroup) {
  let live = true;
  if (group.ownerType === 'project' || group.ownerType === 'article') {
    const { data: content, error } = await owner.client.from('cms_content')
      .select('id,content_type,publication_state')
      .eq('id', group.ownerId)
      .maybeSingle();
    if (error) {
      console.error('CMS media assignment owner lookup failed:', error.message);
      return json({ error: 'Could not verify the content record.' }, 503);
    }
    if (!content || content.content_type !== group.ownerType) return json({ error: 'The content record no longer exists.' }, 404);
    live = content.publication_state === 'published';
  }
  if (live) {
    const mediaError = await publishMediaByIds(owner.client, group.items.map((item) => item.mediaId));
    if (mediaError) return json({ error: mediaError }, 409);
  }

  const { error: saveError } = await owner.client.rpc('replace_cms_media_assignments', {
    p_owner_type: group.ownerType,
    p_owner_id: group.ownerId,
    p_field_key: group.fieldKey,
    p_items: group.items,
  });
  if (saveError) {
    const diagnostic = {
      code: saveError.code || undefined,
      message: saveError.message,
      details: saveError.details || undefined,
      hint: saveError.hint || undefined,
    };
    console.error('CMS media assignment RPC failed:', diagnostic);
    return json({ error: 'Could not save these photos.', diagnostic }, 503);
  }
  await writeCmsActivity(owner.client, {
    actorId: owner.session.user.id,
    action: 'updated_media_assignments',
    contentType: group.ownerType,
    contentSlug: group.ownerId,
    details: { fieldKey: group.fieldKey, itemCount: group.items.length, live },
  });

  const warning = live && group.deploy && !await triggerCmsDeployment()
    ? 'The photos were saved, but the public site rebuild could not be started.'
    : undefined;
  return json({ saved: true, live, count: group.items.length, warning });
}

export const PUT: APIRoute = async ({ request, cookies }) => {
  if (!isSameOrigin(request, new URL(request.url).origin)) return json({ error: 'Request origin could not be verified.' }, 403);
  const owner = await authorize(request, cookies);
  if (!owner.ok) return owner.response;
  const { body, error } = await readBody(request);
  if (error) return error;
  const input = mediaAssignmentGroupSchema.safeParse(body);
  if (!input.success) return json({ error: 'Some of these photo details are invalid.', details: input.error.issues }, 400);
  return saveGroup(owner, input.data);
};

const placeSchema = z.object({
  ownerType: z.string(), ownerId: z.string().trim().min(1).max(200), fieldKey: z.string(),
  mediaIds: z.array(z.uuid()).min(1).max(MAX_MEDIA_PER_FIELD),
});

/** Adds images to a field without disturbing the ones already there. A single-image field takes the first one instead. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!isSameOrigin(request, new URL(request.url).origin)) return json({ error: 'Request origin could not be verified.' }, 403);
  const owner = await authorize(request, cookies);
  if (!owner.ok) return owner.response;
  const { body, error } = await readBody(request);
  if (error) return error;
  const input = placeSchema.safeParse(body);
  if (!input.success) return json({ error: 'Choose up to 80 images and a place to put them.' }, 400);
  const { ownerType, ownerId, fieldKey, mediaIds } = input.data;
  const slot = findMediaSlot(ownerType, ownerId, fieldKey);
  if (!slot) return json({ error: 'That place does not take images.' }, 400);

  const [current, media] = await Promise.all([
    owner.client.from('cms_media_assignments')
      .select('media_id,alt,caption,focal_x,focal_y,display_settings')
      .eq('owner_type', ownerType).eq('owner_id', ownerId).eq('field_key', fieldKey).order('position'),
    owner.client.from('cms_media').select('id,alt,caption').in('id', mediaIds),
  ]);
  if (current.error || media.error) {
    console.error('Media placement lookup failed:', (current.error ?? media.error)?.message);
    return json({ error: 'Could not read what is already there, so nothing was changed.' }, 503);
  }
  const mediaById = new Map(media.data.map((item) => [item.id, item]));
  const existing = current.data.map((item) => ({
    mediaId: item.media_id, alt: item.alt, caption: item.caption,
    focalX: Number(item.focal_x), focalY: Number(item.focal_y), displaySettings: item.display_settings ?? {},
  }));
  const present = new Set(existing.map((item) => item.mediaId));
  const added = [...new Set(mediaIds)].filter((id) => mediaById.has(id) && !(slot.multiple && present.has(id))).map((id) => ({
    mediaId: id, alt: mediaById.get(id)!.alt, caption: mediaById.get(id)!.caption, focalX: 0.5, focalY: 0.5, displaySettings: {},
  }));
  if (!added.length) return json({ saved: true, live: false, count: existing.length, added: 0 });
  const items = slot.multiple ? [...existing, ...added] : added.slice(0, 1);
  if (items.length > MAX_MEDIA_PER_FIELD) {
    return json({ error: `${slot.label} holds ${MAX_MEDIA_PER_FIELD} images and already has ${existing.length}. Remove some first.` }, 409);
  }
  const response = await saveGroup(owner, { ownerType, ownerId, fieldKey, items, deploy: false });
  if (!response.ok) return response;
  return json({ ...await response.json(), added: slot.multiple ? added.length : 1 });
};
