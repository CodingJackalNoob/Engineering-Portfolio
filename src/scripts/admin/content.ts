import type { ContentRecord } from '../../lib/cms/records';
import { button, confirmAction, debounce, el, guardUnsaved, say } from './dom';
import { pickImages } from './picker';
import { loadSlots, recordSlots } from './slots';
import { api, errorText, isPublic, plural, sendJson, store, type MediaItem } from './store';
import { acceptDrops, createJobs, imageFiles, runJobs } from './upload';

type State = ContentRecord['publication_state'];
type LinkedImage = { src: string; alt?: string; caption?: string };

const root = document.querySelector<HTMLElement>('[data-content-workspace]')!;
const type = root.dataset.contentType as ContentRecord['content_type'];
const pick = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
const recordView = pick('[data-record-view]');
const editorView = pick('[data-editor-view]');
const list = pick('[data-records]');
const listMessage = pick('[data-record-message]');
const form = pick<HTMLFormElement>('#content-editor');
const message = pick('#editor-message');
const title = pick('[data-editor-title]');
const body = pick<HTMLTextAreaElement>('#markdown-body');
const preview = pick('[data-preview]');
const previewToggle = pick('[data-preview-toggle]');
const saveButtons = [...root.querySelectorAll<HTMLButtonElement>('[data-save-state]')];

let records = JSON.parse(pick('[data-initial-records]').textContent ?? '[]') as ContentRecord[];
let current: ContentRecord | null = null;
let clean = '';
let slugEdited = false;
let saving = false;
/** Where the page is, kept here because the browser has already moved on by the time it reports a Back press. */
let address = location.href;
function go(url: string, replace = false) {
  history[replace ? 'replaceState' : 'pushState'](null, '', url);
  address = location.href;
}

/* Form values */
const control = (name: string) => form.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null;
const read = (name: string) => control(name)?.value.trim() ?? '';
const set = (name: string, value: unknown) => {
  const field = control(name);
  if (field instanceof HTMLInputElement && field.type === 'checkbox') field.checked = value === true;
  else if (field) field.value = value === undefined || value === null ? '' : String(value);
};
const commaList = (name: string) => read(name).split(',').map((item) => item.trim()).filter(Boolean);
const snapshot = () => JSON.stringify([...new FormData(form)]);
const isDirty = () => !editorView.hidden && (snapshot() !== clean || recordSlots.some((slot) => slot.hasUnsaved));
const slugify = (value: string) => value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100).replace(/-+$/, '');
const record = (value: unknown) => (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;

const plainFields = type === 'project'
  ? ['title', 'description', 'overview', 'category', 'status', 'designProcess', 'hardware', 'software', 'progress', 'challenges', 'futureImprovements', 'videoEmbed', 'coverImage', 'coverAlt']
  : ['title', 'description', 'subtitle', 'category', 'readingTime', 'seoTitle', 'seoDescription', 'videoEmbed', 'coverImage', 'coverAlt'];
const linkFields = ['github', 'documentation', 'video', 'external'];
const linkedImages = () => (Array.isArray(current?.data.images) ? current.data.images : []) as LinkedImage[];

function fillForm(item: ContentRecord | null) {
  form.reset();
  const data = item?.data ?? {};
  set('id', item?.id);
  if (item) for (const name of plainFields) set(name, data[name]);
  set('slug', item?.slug);
  set('featured', data.featured);
  set('body', item?.body);
  set('date', item ? String(data.date ?? '').slice(0, 10) : new Date().toLocaleDateString('en-CA'));
  if (type === 'project') {
    set('technologies', (data.technologies as string[] | undefined)?.join(', '));
    for (const name of ['startDate', 'completionDate']) set(name, String(data[name] ?? '').slice(0, 10));
    set('latitude', record(data.location).latitude);
    set('longitude', record(data.location).longitude);
    set('images', linkedImages().map((image) => image.src).join('\n'));
    for (const name of linkFields) set(name, record(data.links)[name]);
  } else {
    set('tags', (data.tags as string[] | undefined)?.join(', '));
  }
  const scheduled = item?.scheduled_at ? new Date(item.scheduled_at) : null;
  set('scheduledAt', scheduled ? new Date(scheduled.getTime() - scheduled.getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : '');
  pick<HTMLDetailsElement>('[data-schedule]').open = Boolean(scheduled);
  pick('[data-old-images]').hidden = !read('coverImage') && !read('images');
  slugEdited = Boolean(item);
  clean = snapshot();
}

function buildData(state: State) {
  const data: Record<string, unknown> = { ...current?.data };
  for (const name of plainFields) data[name] = read(name) || undefined;
  Object.assign(data, { slug: read('slug'), date: read('date'), featured: (control('featured') as HTMLInputElement).checked });
  if (type === 'project') {
    Object.assign(data, {
      technologies: commaList('technologies'),
      startDate: read('startDate') || undefined,
      completionDate: read('completionDate') || undefined,
      location: read('latitude') && read('longitude') ? { latitude: Number(read('latitude')), longitude: Number(read('longitude')) } : undefined,
      images: read('images').split('\n').map((src) => src.trim()).filter(Boolean)
        .map((src) => linkedImages().find((image) => image.src === src) ?? { src, alt: read('title') }),
      links: Object.fromEntries(linkFields.map((name) => [name, read(name) || undefined])),
    });
  } else {
    Object.assign(data, { tags: commaList('tags'), readingTime: read('readingTime') ? Number(read('readingTime')) : undefined, draft: state !== 'published' });
  }
  return data;
}

/* The list */
const stateLabel = (item: ContentRecord) => item.publication_state === 'published' ? 'Live'
  : item.publication_state === 'scheduled' ? `Scheduled for ${new Date(item.scheduled_at!).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` : 'Draft';

function renderList() {
  if (!records.length) {
    if (!list.children.length) list.replaceChildren(el('p', { className: 'empty', textContent: `No ${type}s yet.` }));
    return;
  }
  list.replaceChildren(el('ul', { className: 'record-list' }, ...records.map((item) => {
    const name = String(item.data.title ?? item.slug);
    const open = el('a', { href: `?edit=${item.id}`, textContent: name });
    open.addEventListener('click', (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey) return;
      event.preventDefault();
      go(open.href);
      route();
    });
    const actions = el('div', { className: 'button-row' });
    if (item.publication_state === 'published') actions.append(el('a', { className: 'button small', href: `/${type === 'project' ? 'projects' : 'blog'}/${item.slug}/`, target: '_blank', textContent: 'View' }));
    actions.append(button('Delete', () => void removeRecord(item), 'button small danger'));
    return el('li', {}, el('div', {}, el('h2', {}, open),
      el('p', { className: `status ${item.publication_state === 'published' ? '' : 'planning'}`, textContent: `${stateLabel(item)} · edited ${new Date(item.updated_at).toLocaleDateString([], { dateStyle: 'medium' })}` })), actions);
  })));
}

async function removeRecord(item: ContentRecord) {
  const name = String(item.data.title ?? item.slug);
  const where = item.publication_state === 'published' ? 'It comes off the live site too. ' : '';
  if (!await confirmAction(`Delete ${name}?`, `${where}This cannot be undone. Its photos stay in your library.`, `Delete ${type}`)) return;
  say(listMessage, `Deleting ${name}…`);
  try {
    const result = await api<{ warning?: string }>(`/api/admin/content/?id=${encodeURIComponent(item.id)}`, { method: 'DELETE' });
    records = records.filter((other) => other.id !== item.id);
    list.replaceChildren();
    renderList();
    say(listMessage, result.warning ?? `Deleted ${name}.`, Boolean(result.warning));
  } catch (error) {
    say(listMessage, errorText(error, 'Could not delete it.'), true);
  }
}

/* The editor */
function describeButtons() {
  const [draft, publish] = ['draft', 'published'].map((state) => saveButtons.find((item) => item.dataset.saveState === state)!);
  const live = current?.publication_state === 'published';
  draft.textContent = live ? 'Take off the site' : 'Save draft';
  publish.textContent = live ? 'Update live site' : 'Publish';
}

function openEditor(item: ContentRecord | null) {
  current = item;
  fillForm(item);
  title.textContent = item ? String(item.data.title ?? item.slug) : `New ${type}`;
  describeButtons();
  say(message, '');
  showPreview(false);
  for (const slot of recordSlots) slot.setOwner(item?.id ?? '');
  if (item) void loadSlots(recordSlots, type, item.id);
  recordView.hidden = true;
  editorView.hidden = false;
  window.scrollTo(0, 0);
  title.focus({ preventScroll: true });
}

function route() {
  const query = new URLSearchParams(location.search);
  const id = query.get('edit');
  const item = records.find((other) => other.id === id);
  if (item) openEditor(item);
  else if (query.has('new')) openEditor(null);
  else {
    editorView.hidden = true;
    recordView.hidden = false;
    current = null;
    renderList();
    if (id) say(listMessage, `That ${type} no longer exists.`, true);
  }
}

async function leaveEditor() {
  if (isDirty() && !await confirmAction('Leave without saving?', 'Your latest changes have not been saved.', 'Leave')) return false;
  clean = snapshot();
  for (const slot of recordSlots) slot.setOwner('');
  return true;
}

/** Points at the first invalid field, opening its section if it is folded away. */
function isValid() {
  const invalid = [...form.elements].find((field) => field instanceof HTMLElement && 'checkValidity' in field && !(field as HTMLInputElement).checkValidity()) as HTMLInputElement | undefined;
  if (!invalid) return true;
  const section = invalid.closest('details');
  if (section) section.open = true;
  invalid.reportValidity();
  say(message, 'One field needs fixing first.', true);
  return false;
}

async function save(state: State) {
  if (saving) return;
  if (!slugEdited || !read('slug')) set('slug', slugify(read('title')));
  if (!isValid()) return;
  if (!read('slug')) { say(message, 'Add a title with some letters or numbers in it.', true); return; }
  if (state === 'scheduled' && !read('scheduledAt')) { say(message, 'Pick a date and time to publish.', true); return; }
  if (state === 'draft' && current?.publication_state === 'published'
    && !await confirmAction('Take this off the site?', 'It becomes a draft that only you can see.', 'Take off the site')) return;

  saving = true;
  for (const item of saveButtons) item.disabled = true;
  say(message, state === 'published' ? 'Publishing…' : 'Saving…');
  try {
    const sent = snapshot();
    const wasLive = current?.publication_state === 'published';
    const data = buildData(state);
    if (current) for (const slot of recordSlots) if (!await slot.settle()) throw new Error('Some photos could not be saved. Check the photo section, then try again.');
    const result = await sendJson<{ item: Pick<ContentRecord, 'id' | 'slug' | 'publication_state' | 'scheduled_at' | 'updated_at'>; warning?: string }>('/api/admin/content/', current ? 'PUT' : 'POST', {
      id: current?.id, type, state, data, body: body.value,
      scheduledAt: state === 'scheduled' ? new Date(read('scheduledAt')).toISOString() : undefined,
    });
    const saved: ContentRecord = { ...result.item, content_type: type, data: JSON.parse(JSON.stringify(data)), body: body.value };
    const isNew = !current;
    current = saved;
    records = [saved, ...records.filter((item) => item.id !== saved.id)];
    slugEdited = true;
    set('id', saved.id);
    clean = JSON.stringify((JSON.parse(sent) as Array<[string, string]>).map(([name, value]) => [name, name === 'id' ? saved.id : value]));
    if (isNew) {
      go(`?edit=${saved.id}`, true);
      for (const slot of recordSlots) slot.adopt(saved.id);
      for (const slot of recordSlots) await slot.settle();
    }
    title.textContent = String(data.title);
    describeButtons();
    say(message, result.warning ?? {
      published: 'Published. The live site updates in a minute or two.',
      scheduled: `Scheduled for ${new Date(read('scheduledAt')).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.`,
      draft: wasLive ? 'Saved as a draft. It leaves the site in a minute or two.' : 'Draft saved.',
    }[state], Boolean(result.warning));
  } catch (error) {
    say(message, errorText(error, 'Could not save.'), true);
  } finally {
    saving = false;
    for (const item of saveButtons) item.disabled = false;
  }
}

/* Writing tools */
function insert(text: string, start = body.selectionStart, end = body.selectionEnd) {
  body.focus();
  body.setRangeText(text, start, end, 'end');
  body.dispatchEvent(new Event('input', { bubbles: true }));
}

let previewRun = 0;
async function renderPreview() {
  if (preview.hidden) return;
  const run = ++previewRun;
  const [{ marked }, { default: DOMPurify }] = await Promise.all([import('marked'), import('dompurify')]);
  const html = DOMPurify.sanitize(await marked.parse(body.value));
  if (run === previewRun) preview.innerHTML = html || '<p class="hint">Nothing written yet.</p>';
}
const previewSoon = debounce(() => void renderPreview(), 150);
function showPreview(on: boolean) {
  preview.hidden = !on;
  previewToggle.setAttribute('aria-pressed', String(on));
  body.closest('.writer')!.classList.toggle('has-preview', on);
  void renderPreview();
}

/** Photos in the text are linked directly, so they have to be public. */
async function insertPhotos(items: MediaItem[]) {
  if (!items.length) return;
  const waiting = items.filter((item) => !isPublic(item)).map((item) => item.id);
  let published: MediaItem[] = [];
  if (waiting.length) {
    const result = await sendJson<{ items: MediaItem[]; failed: unknown[] }>('/api/admin/media/', 'PATCH', { action: 'publish', ids: waiting });
    if (result.failed.length) throw new Error(`${plural(result.failed.length, 'photo')} could not be made public.`);
    published = result.items;
    store.put(published);
  }
  insert(items.map((item) => {
    const image = published.find((other) => other.id === item.id) ?? item;
    return `\n![${(image.alt || 'Describe this photo').replace(/[[\]]/g, '')}](${image.url})\n`;
  }).join(''));
  say(message, 'Photo added. Replace the text in the square brackets with a description.');
}

async function uploadIntoBody(files: File[]) {
  if (!files.length) return;
  say(message, `Uploading ${plural(files.length, 'photo')}…`);
  const jobs = await runJobs(createJobs(files), { publish: true }, () => undefined);
  try {
    await insertPhotos(jobs.flatMap((job) => job.item ? [job.item] : []));
    const failed = jobs.find((job) => job.state === 'failed');
    if (failed) say(message, `${failed.file.name}: ${failed.error}`, true);
  } catch (error) {
    say(message, errorText(error, 'Could not add the photo.'), true);
  }
}

for (const item of root.querySelectorAll<HTMLButtonElement>('[data-prefix]')) {
  item.addEventListener('click', () => {
    // Applies to every selected line, starting from the beginning of the first.
    const start = body.value.lastIndexOf('\n', body.selectionStart - 1) + 1;
    const end = body.selectionEnd;
    insert(body.value.slice(start, end).split('\n').map((line) => `${item.dataset.prefix}${line}`).join('\n'), start, end);
  });
}
for (const item of root.querySelectorAll<HTMLButtonElement>('[data-wrap]')) {
  item.addEventListener('click', () => {
    const mark = item.dataset.wrap!;
    const gap = 'block' in item.dataset ? '\n' : '';
    const { selectionStart: start, selectionEnd: end } = body;
    const inside = body.value.slice(start, end);
    insert(`${mark}${gap}${inside}${gap}${mark}`);
    const from = start + mark.length + gap.length;
    body.setSelectionRange(from, from + inside.length);
  });
}
pick('[data-insert-link]').addEventListener('click', () => {
  const start = body.selectionStart;
  const text = body.value.slice(start, body.selectionEnd) || 'link text';
  insert(`[${text}](https://)`);
  body.setSelectionRange(start + text.length + 3, start + text.length + 11);
});
pick('[data-insert-photo]').addEventListener('click', async () => {
  const position = body.selectionStart;
  const items = await pickImages({ multiple: true, title: 'Add photos to the text' });
  body.setSelectionRange(position, position);
  try { await insertPhotos(items); }
  catch (error) { say(message, errorText(error, 'Could not add the photo.'), true); }
});
previewToggle.addEventListener('click', () => showPreview(preview.hidden));
body.addEventListener('input', previewSoon);
acceptDrops(body, (files) => void uploadIntoBody(files));
body.addEventListener('paste', (event) => {
  const files = imageFiles(event.clipboardData);
  if (!files.length || event.clipboardData?.types.includes('text/plain')) return;
  event.preventDefault();
  void uploadIntoBody(files);
});

/* Wiring */
control('title')!.addEventListener('input', () => { if (!slugEdited) set('slug', slugify(read('title'))); });
control('slug')!.addEventListener('input', () => { slugEdited = Boolean(read('slug')); });
form.addEventListener('submit', (event) => event.preventDefault());
for (const item of saveButtons) item.addEventListener('click', () => void save(item.dataset.saveState as State));
document.addEventListener('keydown', (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key === 's' && !editorView.hidden) {
    event.preventDefault();
    void save(current?.publication_state ?? 'draft');
  }
});
pick('[data-new-content]').addEventListener('click', () => { go('?new'); route(); });
pick('[data-close-editor]').addEventListener('click', async () => {
  if (!await leaveEditor()) return;
  go(location.pathname);
  say(listMessage, '');
  route();
});
window.addEventListener('popstate', async () => {
  const target = location.href;
  if (isDirty()) {
    // Stay on the open record while asking.
    go(address);
    if (!await leaveEditor()) return;
    go(target, true);
  }
  address = target;
  route();
});
guardUnsaved(isDirty);
if (records.length || !list.children.length) route();
