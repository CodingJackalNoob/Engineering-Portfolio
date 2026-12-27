import { button, confirmAction, el, say } from './dom';
import { queueSiteUpdate } from './site-update';
import { api, errorText, fillDestinations, findDestination, formatBytes, isPublic, plural, sendJson, store, type MediaItem } from './store';
import { acceptDrops, createJobs, FILE_ACCEPT, imageFiles, prepare, runJobs, type UploadJob } from './upload';

const find = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const page = find('[data-library]');
const grid = find('[data-library-grid]');
const status = find('[data-library-status]');
const search = find<HTMLInputElement>('[data-library-search]');
const filterButtons = [...page.querySelectorAll<HTMLButtonElement>('[data-library-filter]')];
const uploadTo = find<HTMLSelectElement>('[data-upload-destination]');
const uploadHint = find('[data-upload-hint]');
const fileInput = find<HTMLInputElement>('[data-upload-input]');
const selectAll = find<HTMLInputElement>('[data-select-all]');
const selectAllLabel = find('[data-select-all-label]');
const selectCopies = find<HTMLButtonElement>('[data-select-copies]');
const bar = find('[data-selection-bar]');
const barCount = find('[data-selection-count]');
const placeSelect = find<HTMLSelectElement>('[data-selection-place]');
const placeButton = find<HTMLButtonElement>('[data-selection-place-go]');
const deleteButton = find<HTMLButtonElement>('[data-selection-delete]');

type Filter = 'all' | 'used' | 'unused' | 'copies';
let filter: Filter = 'all';
let visible: MediaItem[] = [];
let jobs: UploadJob[] = [];
let lastTicked = '';
let busy = false;
const selected = new Set<string>();
const tiles = new Map<string, { signature: string; node: HTMLElement }>();
const jobTiles = new Map<string, HTMLElement>();

/** Copies of an image beyond the one worth keeping: placed first, then public, described, and oldest. */
function extraCopies(items: MediaItem[]) {
  const groups = new Map<string, MediaItem[]>();
  for (const item of items) {
    const key = `${item.original_name}|${item.size_bytes}|${item.width}|${item.height}`;
    groups.set(key, [...groups.get(key) ?? [], item]);
  }
  const worth = (item: MediaItem) => (item.uses.length ? 4 : 0) + (isPublic(item) ? 2 : 0) + (item.alt ? 1 : 0);
  return new Set([...groups.values()].flatMap((group) => group
    .sort((a, b) => worth(b) - worth(a) || a.created_at.localeCompare(b.created_at))
    .slice(1).filter((item) => !item.uses.length).map((item) => item.id)));
}

function renderTile(item: MediaItem) {
  const signature = [item.thumb, item.original_name, item.alt, item.uses.map((use) => store.describeUse(use)).join()].join('|');
  const existing = tiles.get(item.id);
  if (existing?.signature === signature) return existing.node;
  const check = el('input', { type: 'checkbox', className: 'tile-check' });
  check.setAttribute('aria-label', `Select ${item.original_name}`);
  const open = el('button', { type: 'button', className: 'tile-open' },
    el('img', { src: item.thumb ?? '', alt: item.alt, loading: 'lazy', decoding: 'async' }));
  open.setAttribute('aria-label', `Open ${item.original_name}`);
  const node = el('article', { className: 'tile', dataset: { id: item.id } }, open, check,
    el('p', { className: 'tile-name', textContent: item.original_name, title: item.original_name }),
    el('p', { className: 'tile-use', textContent: item.uses.length ? [...new Set(item.uses.map((use) => store.describeUse(use)))].join(', ') : 'Not used' }));
  tiles.set(item.id, { signature, node });
  return node;
}

function renderJob(job: UploadJob) {
  let node = jobTiles.get(job.key);
  if (!node) {
    node = el('article', { className: 'tile' }, el('div', { className: 'tile-open' }, el('img', { src: job.preview, alt: '' })), el('p', { className: 'tile-name', textContent: job.file.name }), el('div', {}));
    jobTiles.set(job.key, node);
  }
  const failed = job.state === 'failed';
  node.classList.toggle('is-uploading', !failed);
  node.classList.toggle('is-failed', failed);
  node.lastElementChild!.replaceChildren(...failed
    ? [el('p', { className: 'tile-use is-error', textContent: job.error }), button('Try again', () => void upload([job.file], job), 'text-button'), ' ', button('Dismiss', () => { dropJob(job); render(); }, 'text-button')]
    : [el('p', { className: 'tile-use', textContent: job.state === 'waiting' ? 'Waiting…' : 'Uploading…' })]);
  return node;
}

function dropJob(job: UploadJob) {
  jobs = jobs.filter((item) => item !== job);
  jobTiles.delete(job.key);
}

function render() {
  const copies = extraCopies(store.items);
  const matches: Record<Filter, (item: MediaItem) => boolean> = {
    all: () => true,
    used: (item) => item.uses.length > 0,
    unused: (item) => !item.uses.length,
    copies: (item) => copies.has(item.id),
  };
  if (filter === 'copies' && !copies.size) filter = 'all';
  for (const item of filterButtons) {
    const key = item.dataset.libraryFilter as Filter;
    item.setAttribute('aria-pressed', String(key === filter));
    item.querySelector('span')!.textContent = String(store.items.filter(matches[key]).length);
    item.hidden = key === 'copies' && !copies.size;
  }
  const query = search.value.trim().toLowerCase();
  visible = store.items.filter((item) => matches[filter](item)
    && (!query || `${item.original_name} ${item.alt} ${item.caption} ${item.folder}`.toLowerCase().includes(query)));

  const known = new Set(store.items.map((item) => item.id));
  for (const id of tiles.keys()) if (!known.has(id)) tiles.delete(id);
  // Only what is on screen can stay selected, so nothing unseen is ever deleted.
  const shown = new Set(visible.map((item) => item.id));
  for (const id of selected) if (!shown.has(id)) selected.delete(id);

  const nodes = [...jobs.filter((job) => job.state !== 'done').map(renderJob), ...visible.map(renderTile)];
  // Leave the grid alone when nothing moved, which keeps focus and scroll position.
  if (nodes.length !== grid.children.length || nodes.some((node, index) => grid.children[index] !== node)) grid.replaceChildren(...nodes);
  if (!nodes.length) {
    grid.replaceChildren(el('p', { className: 'empty', textContent: !store.loaded ? 'Loading your photos…' : store.items.length ? 'No photos match.' : 'No photos yet. Drop some above to start.' }));
  }
  renderSelection(copies);
}

function renderSelection(copies = extraCopies(store.items)) {
  for (const item of visible) {
    const node = tiles.get(item.id)?.node;
    node?.classList.toggle('is-selected', selected.has(item.id));
    const check = node?.querySelector<HTMLInputElement>('.tile-check');
    if (check) check.checked = selected.has(item.id);
  }
  grid.classList.toggle('is-selecting', selected.size > 0);
  selectAll.disabled = !visible.length;
  selectAll.checked = visible.length > 0 && selected.size === visible.length;
  selectAll.indeterminate = selected.size > 0 && selected.size < visible.length;
  selectAllLabel.textContent = `Select all ${visible.length || ''}`.trim();
  selectCopies.hidden = !copies.size;
  selectCopies.textContent = copies.size === 1 ? 'Select 1 extra copy' : `Select ${copies.size} extra copies`;
  bar.hidden = !selected.size;
  barCount.textContent = `${selected.size} selected`;
  placeButton.disabled = busy || !placeSelect.value;
  deleteButton.disabled = busy;
}

function toggle(id: string, range: boolean) {
  const turnOn = !selected.has(id);
  const from = visible.findIndex((item) => item.id === lastTicked);
  const to = visible.findIndex((item) => item.id === id);
  const targets = range && from >= 0 ? visible.slice(Math.min(from, to), Math.max(from, to) + 1) : [visible[to]];
  for (const item of targets) if (turnOn) selected.add(item.id); else selected.delete(item.id);
  lastTicked = id;
  renderSelection();
}

/** Deletes in batches, keeping anything the server says is still in use. */
async function remove(ids: string[]) {
  const items = ids.flatMap((id) => store.get(id) ?? []);
  const free = items.filter((item) => !item.uses.length);
  const kept = items.length - free.length;
  if (!free.length) {
    say(status, `${kept === 1 ? 'That photo is' : 'Those photos are'} on the site. Take ${kept === 1 ? 'it' : 'them'} off the page first, under “On the site”.`, true);
    return false;
  }
  const question = `Delete ${plural(free.length, 'photo')}?`;
  if (!await confirmAction(question, `This cannot be undone.${kept ? ` ${plural(kept, 'selected photo')} on the site will be kept.` : ''}`, question.replace('?', ''))) return false;
  busy = true;
  renderSelection();
  let deleted = 0;
  const skipped: Array<{ id: string; reason: string }> = [];
  let warning = '';
  try {
    for (let start = 0; start < free.length; start += 100) {
      say(status, `Deleting ${plural(free.length, 'photo')}…`);
      const result = await sendJson<{ deleted: string[]; skipped: typeof skipped; warning?: string }>('/api/admin/media/', 'DELETE', { ids: free.slice(start, start + 100).map((item) => item.id) });
      deleted += result.deleted.length;
      skipped.push(...result.skipped);
      warning ||= result.warning ?? '';
      result.deleted.forEach((id) => selected.delete(id));
      store.remove(result.deleted);
    }
    selected.clear();
    const reason = skipped.length ? ` ${plural(skipped.length, 'photo')} kept: ${store.get(skipped[0].id)?.original_name ?? 'one'} is ${skipped[0].reason}.` : '';
    say(status, `Deleted ${plural(deleted, 'photo')}.${reason} ${warning}`.trim(), Boolean(skipped.length || warning));
  } catch (error) {
    say(status, `${deleted ? `Deleted ${deleted}, then stopped. ` : ''}${errorText(error, 'Could not delete these photos.')}`, true);
  } finally {
    busy = false;
    render();
  }
  return deleted > 0;
}

async function placeOnSite(key: string, ids: string[]) {
  const destination = findDestination(key);
  if (!destination) throw new Error('Choose where the photos should go.');
  const { added, live } = await store.place(destination, ids);
  if (live) queueSiteUpdate();
  if (!added) return `Already in ${destination.name}.`;
  const leftOut = !destination.multiple && ids.length > 1 ? ` It holds one photo, so the other ${ids.length - 1} stayed in the library.` : '';
  return `${plural(added, 'photo')} added to ${destination.name}.${leftOut}`;
}

async function upload(files: File[], retry?: UploadJob) {
  if (!files.length) { say(status, 'Those files are not images.', true); return; }
  if (retry) dropJob(retry);
  const key = uploadTo.value;
  const destination = findDestination(key);
  const batch = createJobs(files);
  jobs = [...batch, ...jobs];
  const report = () => {
    const settled = batch.filter((job) => job.state === 'done' || job.state === 'failed').length;
    say(status, `Uploading ${Math.min(settled + 1, batch.length)} of ${batch.length}…`);
    render();
  };
  report();
  await runJobs(batch, { publish: Boolean(destination?.live) }, report);
  batch.filter((job) => job.state === 'done').forEach(dropJob);
  render();

  const ids = [...new Set(batch.flatMap((job) => job.item ? [job.item.id] : []))];
  const copies = batch.filter((job) => job.duplicate).length;
  const failed = batch.filter((job) => job.state === 'failed').length;
  const notes = [
    copies ? `${plural(copies, 'photo')} ${copies === 1 ? 'was' : 'were'} already in the library, so no copy was made.` : '',
    failed ? `${plural(failed, 'photo')} did not upload.` : '',
  ].filter(Boolean).join(' ');
  try {
    const fresh = batch.filter((job) => job.state === 'done' && !job.duplicate).length;
    const result = ids.length && destination ? await placeOnSite(key, ids) : fresh ? `${plural(fresh, 'photo')} uploaded.` : '';
    say(status, `${result} ${notes}`.trim(), failed > 0);
  } catch (error) {
    say(status, `${plural(ids.length, 'photo')} uploaded, but not placed. ${errorText(error, '')} ${notes}`.trim(), true);
  }
}

function openDetails(item: MediaItem) {
  const dialog = el('dialog', { className: 'sheet details' });
  const heading = el('h2', { id: 'details-title', textContent: item.original_name });
  dialog.setAttribute('aria-labelledby', heading.id);
  const note = el('p', { className: 'hint' });
  note.setAttribute('role', 'status');
  const image = el('img', { src: item.url ?? item.thumb ?? '', alt: item.alt });
  const facts = el('p', { className: 'mono' });
  const input = (label: string, value: string, maxLength: number, help = '') => {
    const control = el('input', { value, maxLength });
    return { control, label: el('label', {}, label, control, ...(help ? [el('small', { textContent: help })] : [])) };
  };
  const name = input('Name', item.original_name, 240);
  name.control.required = true;
  const alt = input('Description', item.alt, 500, 'Read aloud to people who cannot see the photo.');
  const caption = input('Caption', item.caption, 1000);
  const folder = input('Collection', item.folder === 'uncategorized' ? '' : item.folder, 80, 'Optional. Helps you search.');
  const describe = () => {
    facts.textContent = `${item.width} × ${item.height} · ${formatBytes(item.size_bytes)} · ${new Date(item.created_at).toLocaleDateString()}`;
    heading.textContent = item.original_name;
  };
  describe();
  const run = async (working: string, action: () => Promise<string>) => {
    say(note, working);
    dialog.querySelectorAll('button').forEach((node) => { node.disabled = true; });
    try { say(note, await action()); }
    catch (error) { say(note, errorText(error, 'That did not work.'), true); }
    finally { dialog.querySelectorAll('button').forEach((node) => { node.disabled = false; }); }
  };
  const form = el('form', {}, name.label, alt.label, caption.label, folder.label, el('button', { type: 'submit', className: 'button small primary', textContent: 'Save' }));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void run('Saving…', async () => {
      const result = await sendJson<{ item: MediaItem }>('/api/admin/media/', 'PATCH', {
        action: 'update', id: item.id, alt: alt.control.value, caption: caption.control.value, folder: folder.control.value, originalName: name.control.value,
      });
      store.put([result.item]);
      item = store.get(item.id) ?? item;
      describe();
      return 'Saved.';
    });
  });
  const replacement = el('input', { type: 'file', accept: FILE_ACCEPT, className: 'visually-hidden' });
  replacement.addEventListener('change', () => {
    const [file] = imageFiles(replacement.files);
    replacement.value = '';
    if (!file) return;
    void run('Replacing…', async () => {
      const result = await replaceImage(item.id, file);
      store.put([result.item]);
      item = store.get(item.id) ?? item;
      image.src = item.url ?? '';
      name.control.value = item.original_name;
      describe();
      return result.warning ?? 'Replaced everywhere it is used.';
    });
  });
  const copyLink = button('Copy link', () => void run('Getting the link…', async () => {
    if (!isPublic(item)) {
      const result = await sendJson<{ items: MediaItem[]; failed: Array<{ reason: string }> }>('/api/admin/media/', 'PATCH', { action: 'publish', ids: [item.id] });
      if (!result.items.length) throw new Error(`Could not make a public link: ${result.failed[0]?.reason ?? 'the photo is gone'}.`);
      store.put(result.items);
      item = store.get(item.id) ?? item;
    }
    try { await navigator.clipboard.writeText(item.url ?? ''); return 'Link copied. Anyone with it can see this photo.'; }
    catch { return `Copy this link: ${item.url}`; }
  }));
  dialog.append(
    el('div', { className: 'sheet-head' }, heading, button('Close', () => dialog.close())),
    el('div', { className: 'details-body' }, el('div', {}, image, facts,
      el('p', { className: 'hint', textContent: item.uses.length ? `Used in: ${item.uses.map((use) => store.describeUse(use)).join(', ')}` : 'Not used on the site yet.' })), form),
    note,
    el('div', { className: 'button-row sheet-foot' }, el('label', { className: 'button small' }, replacement, 'Replace photo'), copyLink,
      button('Delete', async () => { if (await remove([item.id])) dialog.close(); else if (item.uses.length) say(note, status.textContent ?? '', true); }, 'button small danger')),
  );
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

async function replaceImage(id: string, file: File) {
  const payload = new FormData();
  payload.set('id', id);
  payload.set('file', await prepare(file));
  return api<{ item: MediaItem; warning?: string }>('/api/admin/media/', { method: 'PUT', body: payload });
}

grid.addEventListener('click', (event) => {
  const target = event.target as HTMLElement;
  const id = target.closest<HTMLElement>('[data-id]')?.dataset.id;
  if (!id) return;
  if (target.classList.contains('tile-check') || (target.closest('.tile-open') && selected.size)) toggle(id, event.shiftKey);
  else if (target.closest('.tile-open')) {
    const item = store.get(id);
    if (item) openDetails(item);
  }
});
search.addEventListener('input', render);
for (const item of filterButtons) item.addEventListener('click', () => { filter = item.dataset.libraryFilter as Filter; render(); });
selectAll.addEventListener('change', () => {
  selected.clear();
  if (selectAll.checked) visible.forEach((item) => selected.add(item.id));
  renderSelection();
});
selectCopies.addEventListener('click', () => {
  filter = 'copies';
  search.value = '';
  render();
  visible.forEach((item) => selected.add(item.id));
  renderSelection();
});
find('[data-selection-clear]').addEventListener('click', () => { selected.clear(); renderSelection(); });
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && selected.size && !document.querySelector('dialog[open]')) { selected.clear(); renderSelection(); }
});
deleteButton.addEventListener('click', () => void remove([...selected]));
placeSelect.addEventListener('change', () => renderSelection());
placeButton.addEventListener('click', async () => {
  // Keep the order they appear in, not the order they were ticked.
  const ids = visible.filter((item) => selected.has(item.id)).map((item) => item.id);
  busy = true;
  renderSelection();
  say(status, 'Adding…');
  try {
    say(status, await placeOnSite(placeSelect.value, ids));
    selected.clear();
    placeSelect.value = '';
  } catch (error) {
    say(status, errorText(error, 'Could not place these photos.'), true);
  } finally {
    busy = false;
    renderSelection();
  }
});

const describeDestination = () => {
  const destination = findDestination(uploadTo.value);
  uploadHint.textContent = !destination ? 'They stay private until you put them on a page.'
    : destination.live ? 'They go straight onto the live site.' : 'They show once you publish this draft.';
};
uploadTo.addEventListener('change', describeDestination);
fileInput.accept = FILE_ACCEPT;
fileInput.addEventListener('change', () => { void upload(imageFiles(fileInput.files)); fileInput.value = ''; });
acceptDrops(page, (files) => void upload(files));
document.addEventListener('paste', (event) => {
  if (page.hidden || document.querySelector('dialog[open]')) return;
  const files = imageFiles(event.clipboardData);
  if (!files.length) return;
  event.preventDefault();
  const stamp = new Date().toLocaleString().replace(/[/\\]/g, '-');
  void upload(files.map((file, index) => new File([file], `Pasted ${stamp}${files.length > 1 ? ` ${index + 1}` : ''}.png`, { type: file.type })));
});

store.addEventListener('change', () => {
  fillDestinations(uploadTo, 'In the library only');
  fillDestinations(placeSelect, 'Put on a page…');
  render();
});
fillDestinations(uploadTo, 'In the library only');
fillDestinations(placeSelect, 'Put on a page…');
describeDestination();
render();
store.load().then(() => { if (store.warning) say(status, store.warning, true); }, (error) => {
  say(status, errorText(error, 'Could not load your photos.'), true);
  if (!store.loaded) grid.replaceChildren(button('Try again', () => location.reload()));
});

/* Tabs: the library, and the places photos appear. */
const views = { library: page, site: find('[data-site-photos]') };
const tabs = [...document.querySelectorAll<HTMLAnchorElement>('[data-photo-tab]')];
function showTab() {
  const current = location.hash === '#site' ? 'site' : 'library';
  for (const [name, view] of Object.entries(views)) view.hidden = name !== current;
  for (const tab of tabs) {
    if (tab.dataset.photoTab === current) tab.setAttribute('aria-current', 'true');
    else tab.removeAttribute('aria-current');
  }
}
window.addEventListener('hashchange', showTab);
showTab();
