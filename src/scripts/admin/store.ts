import { mediaSlots, type MediaSlot } from '../../lib/cms/media-slots';

export type MediaUse = { media_id: string; owner_type: string; owner_id: string; field_key: string };
export type MediaItem = {
  id: string;
  bucket: string;
  original_name: string;
  content_type: string;
  size_bytes: number;
  alt: string;
  caption: string;
  folder: string;
  width: number | null;
  height: number | null;
  thumb: string | null;
  url: string | null;
  uses: MediaUse[];
  created_at: string;
  updated_at: string;
};
export type ContentTitle = { id: string; content_type: 'project' | 'article'; slug: string; publication_state: string; title: string | null };
export type Destination = MediaSlot & { ownerId: string; name: string; live: boolean };

type Library = { items: MediaItem[]; content: ContentTitle[]; warning?: string };

const CACHE_KEY = 'studio-media-library';
/** Private previews are signed for an hour; stop reusing them well before that. */
const PREVIEW_LIFETIME = 40 * 60 * 1000;

export const isPublic = (item: Pick<MediaItem, 'bucket'>) => item.bucket === 'portfolio-media';
export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
export const errorText = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;
export const formatBytes = (bytes: number) => bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** Turns validation details from the API into "Check: description (Too big…)". */
function describeFields(fields: unknown) {
  const problems = Array.isArray(fields)
    ? fields.map((issue: { path?: unknown[]; message?: string }) => `${issue.path?.join(' ') || 'form'} (${issue.message ?? 'invalid'})`)
    : Object.entries((fields as { fieldErrors?: Record<string, string[]> } | undefined)?.fieldErrors ?? {}).map(([name, messages]) => `${name} (${messages[0]})`);
  return problems.length ? `Check: ${problems.join(', ')}.` : '';
}

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new Error('Could not reach the server. Check your connection and try again.');
  }
  if (response.status === 401) throw new Error('You have been signed out. Sign in again, then retry.');
  const text = await response.text();
  if (response.status === 413 || text.includes('FUNCTION_PAYLOAD_TOO_LARGE')) throw new Error('This image is too large to send. Try a smaller copy.');
  let body: { error?: string; warning?: string; diagnostic?: { message?: string }; fields?: unknown } = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`The server returned an unexpected response (${response.status}).`);
  }
  if (!response.ok) throw new Error([body.error ?? body.warning ?? 'The request failed.', body.diagnostic?.message, describeFields(body.fields)].filter(Boolean).join(' '));
  return body as T;
}

export const sendJson = <T>(url: string, method: string, body: unknown) =>
  api<T>(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/** The library, held in memory so searching, filtering and edits never wait on the network. */
class MediaStore extends EventTarget {
  items: MediaItem[] = [];
  content: ContentTitle[] = [];
  warning = '';
  loaded = false;
  /** Lets photo fields finish saving before something else changes the same place. */
  beforePlace: Array<() => Promise<unknown>> = [];
  private fetchedAt = 0;
  private changes = 0;
  private loading: Promise<void> | null = null;

  constructor() {
    super();
    try {
      const cached = JSON.parse(sessionStorage.getItem(CACHE_KEY) ?? 'null') as (Library & { fetchedAt: number }) | null;
      if (cached && Date.now() - cached.fetchedAt < PREVIEW_LIFETIME) {
        this.items = cached.items;
        this.content = cached.content;
        this.fetchedAt = cached.fetchedAt;
        this.loaded = true;
      }
    } catch { /* No usable cache: the first load fetches everything. */ }
  }

  get isStale() { return Date.now() - this.fetchedAt > PREVIEW_LIFETIME; }

  /** Loads the library, or quietly checks for changes when it is already on screen. */
  load(): Promise<void> {
    this.loading ??= this.fetchLibrary().finally(() => { this.loading = null; });
    return this.loading;
  }

  private async fetchLibrary() {
    let library: Library;
    let changes: number;
    do {
      // An answer that raced with an edit here could bring deleted images back, so ask again.
      changes = this.changes;
      library = await api<Library>('/api/admin/media/');
    } while (changes !== this.changes);
    const previous = this.isStale ? new Map<string, MediaItem>() : new Map(this.items.map((item) => [item.id, item]));
    const reused = library.items.some((item) => previous.has(item.id) && !isPublic(item));
    this.items = library.items.map((item) => {
      const old = previous.get(item.id);
      // Keep the address the browser already has cached; a re-signed one would download again.
      return old?.thumb && old.updated_at === item.updated_at && old.bucket === item.bucket ? { ...item, thumb: old.thumb, url: old.url } : item;
    });
    this.content = library.content;
    this.warning = library.warning ?? '';
    this.loaded = true;
    if (!reused) this.fetchedAt = Date.now();
    this.announce();
  }

  private announce() {
    try {
      sessionStorage.setItem(CACHE_KEY, JSON.stringify({ items: this.items, content: this.content, fetchedAt: this.fetchedAt }));
    } catch { /* Storage is full or blocked; the next page load just fetches again. */ }
    this.dispatchEvent(new Event('change'));
  }

  private commit() {
    this.changes += 1;
    this.announce();
  }

  get(id: string) { return this.items.find((item) => item.id === id); }

  /** Adds or updates images returned by the API, keeping what is known about where they are used. */
  put(items: Array<Omit<MediaItem, 'uses'> & { uses?: MediaUse[] }>) {
    for (const item of items) {
      const index = this.items.findIndex((existing) => existing.id === item.id);
      if (index >= 0) this.items[index] = { ...item, uses: item.uses ?? this.items[index].uses };
      else this.items.unshift({ ...item, uses: item.uses ?? [] });
    }
    this.items = [...this.items];
    this.commit();
  }

  remove(ids: string[]) {
    const gone = new Set(ids);
    this.items = this.items.filter((item) => !gone.has(item.id));
    this.commit();
  }

  /** Records which images one place now holds. */
  setPlaced(ownerType: string, ownerId: string, fieldKey: string, mediaIds: string[]) {
    const placed = new Set(mediaIds);
    this.items = this.items.map((item) => {
      const others = item.uses.filter((use) => !(use.owner_type === ownerType && use.owner_id === ownerId && use.field_key === fieldKey));
      if (!placed.has(item.id) && others.length === item.uses.length) return item;
      return { ...item, uses: placed.has(item.id) ? [...others, { media_id: item.id, owner_type: ownerType, owner_id: ownerId, field_key: fieldKey }] : others };
    });
    this.commit();
  }

  /** Adds library images to a place on the site and returns how many were new there. */
  async place(destination: Destination, ids: string[]) {
    await Promise.all(this.beforePlace.map((settle) => settle()));
    const { ownerType, ownerId, fieldKey } = destination;
    const result = await sendJson<{ added: number; live: boolean }>('/api/admin/media-assignments/', 'POST', { ownerType, ownerId, fieldKey, mediaIds: ids });
    const already = this.items.filter((item) => item.uses.some((use) => use.owner_type === ownerType && use.owner_id === ownerId && use.field_key === fieldKey)).map((item) => item.id);
    this.setPlaced(ownerType, ownerId, fieldKey, destination.multiple ? [...already, ...ids] : ids.slice(0, 1));
    if (result.live) void this.load().catch(() => undefined);
    this.dispatchEvent(new CustomEvent('placed', { detail: destination }));
    return result;
  }

  titleOf(ownerId: string) {
    const record = this.content.find((item) => item.id === ownerId);
    return record ? record.title || record.slug : '';
  }

  destinations(): Destination[] {
    return mediaSlots.flatMap((slot): Destination[] => slot.ownerId
      ? [{ ...slot, ownerId: slot.ownerId, name: slot.label, live: true }]
      : this.content.filter((record) => record.content_type === slot.ownerType).map((record) => ({
        ...slot, ownerId: record.id, name: `${record.title || record.slug}: ${slot.label.toLowerCase()}`, live: record.publication_state === 'published',
      })));
  }

  describeUse(use: MediaUse) {
    const slot = mediaSlots.find((item) => item.ownerType === use.owner_type && item.fieldKey === use.field_key && (!item.ownerId || item.ownerId === use.owner_id));
    if (!slot) return `${use.owner_type} ${use.field_key}`;
    return slot.ownerId ? slot.label : `${this.titleOf(use.owner_id) || `a removed ${use.owner_type}`}: ${slot.label.toLowerCase()}`;
  }
}

export const store = new MediaStore();

// Signed previews should not outlive the session.
document.querySelector('form[action="/api/admin/logout/"]')?.addEventListener('submit', () => sessionStorage.removeItem(CACHE_KEY));
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && store.loaded && store.isStale) void store.load().catch(() => undefined);
});

export const destinationKey = (item: { ownerType: string; ownerId: string; fieldKey: string }) => `${item.ownerType}|${item.ownerId}|${item.fieldKey}`;

/** Fills a select with every place an image can go, grouped by page, project and article. */
export function fillDestinations(select: HTMLSelectElement, placeholder: string) {
  const current = select.value;
  const groups = { page: 'Pages', project: 'Projects', article: 'Articles' };
  const destinations = store.destinations();
  select.replaceChildren(new Option(placeholder, ''), ...Object.entries(groups).flatMap(([type, label]) => {
    const options = destinations.filter((item) => item.ownerType === type);
    if (!options.length) return [];
    if (type !== 'page') options.sort((a, b) => a.name.localeCompare(b.name));
    const group = document.createElement('optgroup');
    group.label = label;
    group.append(...options.map((item) => new Option(item.live ? item.name : `${item.name} (draft)`, destinationKey(item))));
    return [group];
  }));
  select.value = current;
  if (select.selectedIndex < 0) select.value = '';
}

export const findDestination = (key: string) => store.destinations().find((item) => destinationKey(item) === key);
