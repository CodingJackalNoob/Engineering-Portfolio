import type { SupabaseClient } from '@supabase/supabase-js';

type BuildRecord = {
  syncedAt: string;
  content: Record<string, { slug: string; updatedAt: string }>;
  settings: Record<string, string>;
};

// Bundled at build time, so it always describes the deployment that is running.
const files = import.meta.glob<BuildRecord>('/content/.cms-generated/build.json', { eager: true, import: 'default' });
const build = Object.values(files)[0] as BuildRecord | undefined;

export type BuildStatus = { syncedAt: string | null; pending: string[] };

/** Published records and settings that differ from what this deployment was built with. */
export async function getBuildStatus(client: SupabaseClient): Promise<BuildStatus | null> {
  const [content, settings, photos] = await Promise.all([
    client.from('cms_content').select('id,slug,updated_at').eq('publication_state', 'published'),
    client.from('cms_settings').select('key,updated_at').in('key', ['about', 'site']),
    build
      ? client.from('cms_activity').select('id').in('action', ['updated_media_assignments', 'replaced_media'])
        .contains('details', { live: true }).gt('created_at', build.syncedAt).limit(1)
      : null,
  ]);
  if (content.error || settings.error) return null;

  const newer = (saved: string, included: string | undefined) => !included || Date.parse(saved) > Date.parse(included);
  const built = build ?? { syncedAt: null, content: {}, settings: {} } as { syncedAt: string | null } & Omit<BuildRecord, 'syncedAt'>;
  const live = new Set(content.data.map((row) => row.id));
  return {
    syncedAt: built.syncedAt,
    pending: [
      ...content.data.filter((row) => newer(row.updated_at, built.content[row.id]?.updatedAt)).map((row) => row.slug),
      ...Object.entries(built.content).filter(([id]) => !live.has(id)).map(([, item]) => `${item.slug} (removed)`),
      ...settings.data.filter((row) => newer(row.updated_at, built.settings[row.key])).map((row) => (row.key === 'about' ? 'About page' : 'Site settings')),
      ...(photos?.data?.length ? ['Photos'] : []),
    ],
  };
}
