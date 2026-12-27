import type { SupabaseClient } from '@supabase/supabase-js';

export interface CmsMediaStorageRecord {
  id: string;
  bucket: string;
  storage_path: string;
  variants: unknown;
  width: number | null;
  height: number | null;
}

export function getMediaStoragePaths(media: CmsMediaStorageRecord) {
  const paths = new Map<number, string>();
  if (media.variants && typeof media.variants === 'object' && !Array.isArray(media.variants)) {
    for (const [widthLabel, storagePath] of Object.entries(media.variants)) {
      const width = Number(widthLabel);
      if (Number.isSafeInteger(width) && width > 0 && typeof storagePath === 'string') paths.set(width, storagePath);
    }
  }
  paths.set(media.width ?? Math.max(0, ...paths.keys()), media.storage_path);
  return [...paths].sort(([a], [b]) => a - b);
}

export const PRIVATE_BUCKET = 'cms-media-private';
export const PUBLIC_BUCKET = 'portfolio-media';
export const MEDIA_COLUMNS = 'id,bucket,storage_path,original_name,content_type,size_bytes,alt,caption,folder,width,height,variants,created_at,updated_at';
const PREVIEW_SECONDS = 60 * 60;

export interface CmsMediaRecord extends CmsMediaStorageRecord {
  original_name: string;
  content_type: string;
  size_bytes: number;
  alt: string;
  caption: string;
  folder: string;
  created_at: string;
  updated_at: string;
}

export async function mapWithLimit<T, R>(items: T[], limit: number, run: (item: T) => Promise<R>) {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await run(items[index]);
    }
  }));
  return results;
}

/** Adds a small `thumb` and a full-size `url` to each record, signing every private path in one request. */
export async function withPreviews<T extends CmsMediaStorageRecord>(client: SupabaseClient, items: T[]) {
  const previews = items.map((item) => {
    const paths = getMediaStoragePaths(item);
    return { item, small: paths[0][1], large: paths[paths.length - 1][1] };
  });
  const privatePaths = [...new Set(previews.filter(({ item }) => item.bucket !== PUBLIC_BUCKET).flatMap(({ small, large }) => [small, large]))];
  const signed = new Map<string, string>();
  if (privatePaths.length) {
    const { data, error } = await client.storage.from(PRIVATE_BUCKET).createSignedUrls(privatePaths, PREVIEW_SECONDS);
    if (error) throw new Error(`Could not create media preview URLs: ${error.message}`);
    for (const entry of data) if (entry.path && entry.signedUrl) signed.set(entry.path, entry.signedUrl);
  }
  const urlFor = (item: T, storagePath: string) => item.bucket === PUBLIC_BUCKET
    ? client.storage.from(PUBLIC_BUCKET).getPublicUrl(storagePath).data.publicUrl
    : signed.get(storagePath) ?? null;
  return previews.map(({ item, small, large }) => ({ ...item, thumb: urlFor(item, small), url: urlFor(item, large) }));
}

export async function storeVariants(client: SupabaseClient, bucket: string, prefix: string, variants: Record<string, Buffer>) {
  const paths = Object.fromEntries(Object.keys(variants).map((width) => [width, `${prefix}/${width}.webp`]));
  const results = await Promise.all(Object.entries(variants).map(([width, bytes]) =>
    client.storage.from(bucket).upload(paths[width], bytes, { contentType: 'image/webp', cacheControl: '31536000', upsert: false })));
  const failed = results.find(({ error }) => error);
  if (failed?.error) {
    const { error: cleanupError } = await client.storage.from(bucket).remove(Object.values(paths));
    if (cleanupError) console.error('Failed to clean up partial image upload:', cleanupError.message);
    throw new Error(failed.error.message);
  }
  return paths;
}

async function publishOne(client: SupabaseClient, record: CmsMediaRecord): Promise<CmsMediaRecord> {
  const paths = getMediaStoragePaths(record).map(([, storagePath]) => storagePath);
  await Promise.all(paths.map(async (storagePath) => {
    const { data, error } = await client.storage.from(PRIVATE_BUCKET).download(storagePath);
    if (error || !data) throw new Error(`could not read a private copy (${error?.message ?? 'missing file'})`);
    // The path holds this image's own id, so an upsert only ever replaces a copy left by an interrupted publish.
    const { error: uploadError } = await client.storage.from(PUBLIC_BUCKET).upload(storagePath, Buffer.from(await data.arrayBuffer()), {
      contentType: 'image/webp', cacheControl: '31536000', upsert: true,
    });
    if (uploadError) throw new Error(`could not store a public copy (${uploadError.message})`);
  }));
  const { data: item, error: updateError } = await client.from('cms_media')
    .update({ bucket: PUBLIC_BUCKET, updated_at: new Date().toISOString() })
    .eq('id', record.id).select(MEDIA_COLUMNS).single();
  if (updateError) throw new Error(`could not update the library record (${updateError.message})`);
  const { error: cleanupError } = await client.storage.from(PRIVATE_BUCKET).remove(paths);
  if (cleanupError) console.error('Private media cleanup failed:', cleanupError.message);
  return item as CmsMediaRecord;
}

/** Moves private images to the public bucket. Images that are already public come back unchanged. */
export async function publishMedia(client: SupabaseClient, records: CmsMediaRecord[]) {
  const published: CmsMediaRecord[] = [];
  const failed: Array<{ id: string; reason: string }> = [];
  await mapWithLimit(records, 4, async (record) => {
    if (record.bucket === PUBLIC_BUCKET) { published.push(record); return; }
    try {
      published.push(await publishOne(client, record));
    } catch (error) {
      // Another request may have finished publishing the same image first.
      const { data: latest } = await client.from('cms_media').select(MEDIA_COLUMNS).eq('id', record.id).maybeSingle();
      if (latest?.bucket === PUBLIC_BUCKET) { published.push(latest as CmsMediaRecord); return; }
      const reason = error instanceof Error ? error.message : 'unknown error';
      console.error(`Publishing media ${record.id} failed:`, reason);
      failed.push({ id: record.id, reason });
    }
  });
  return { published, failed };
}

/** Makes sure images about to appear on the public site are in the public bucket. Returns a message if that is not possible. */
export async function publishMediaByIds(client: SupabaseClient, ids: string[]): Promise<string | null> {
  const unique = [...new Set(ids)];
  if (!unique.length) return null;
  const { data, error } = await client.from('cms_media').select(MEDIA_COLUMNS).in('id', unique);
  if (error) {
    console.error('Assigned media lookup failed:', error.message);
    return 'Could not check the selected images. Try again.';
  }
  if (data.length !== unique.length) return 'One of these images is no longer in the library. Reload the page and pick it again.';
  const { failed } = await publishMedia(client, data as CmsMediaRecord[]);
  return failed.length ? `Could not publish ${failed.length} of the images: ${failed[0].reason}.` : null;
}
