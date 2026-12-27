import type { SupabaseClient } from '@supabase/supabase-js';

export type ContentRecord = {
  id: string;
  content_type: 'project' | 'article';
  slug: string;
  data: Record<string, unknown>;
  body: string;
  publication_state: 'draft' | 'scheduled' | 'published';
  scheduled_at: string | null;
  updated_at: string;
};

export const CONTENT_COLUMNS = 'id,content_type,slug,data,body,publication_state,scheduled_at,updated_at';

export async function loadContent(client: SupabaseClient, type?: 'project' | 'article'): Promise<ContentRecord[] | null> {
  let query = client.from('cms_content').select(CONTENT_COLUMNS).order('updated_at', { ascending: false });
  if (type) query = query.eq('content_type', type);
  const { data, error } = await query;
  if (error) {
    console.error('CMS content query failed:', error.message);
    return null;
  }
  return data as ContentRecord[];
}
