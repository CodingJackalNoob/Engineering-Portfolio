import { button, el, say } from './dom';
import { errorText, plural, store, type MediaItem } from './store';
import { acceptDrops, createJobs, FILE_ACCEPT, imageFiles, runJobs } from './upload';

/** Opens the library over the page. Resolves with the chosen images, or an empty list when closed. */
export function pickImages({ multiple, title }: { multiple: boolean; title: string }) {
  return new Promise<MediaItem[]>((resolve) => {
    const chosen: string[] = [];
    let accepted = false;
    const dialog = el('dialog', { className: 'sheet picker' });
    const heading = el('h2', { id: 'picker-title', textContent: title });
    dialog.setAttribute('aria-labelledby', heading.id);
    const search = el('input', { type: 'search', className: 'search', placeholder: 'Search your photos' });
    search.setAttribute('aria-label', 'Search your photos');
    const file = el('input', { type: 'file', accept: FILE_ACCEPT, multiple, className: 'visually-hidden' });
    const upload = el('label', { className: 'button small' }, file, 'Upload new');
    const status = el('p', { className: 'hint' });
    status.setAttribute('role', 'status');
    const grid = el('div', { className: 'picker-grid' });
    const add = button('Add', () => { accepted = true; dialog.close(); }, 'button small primary');
    const tiles = new Map<string, HTMLButtonElement>();

    const render = () => {
      const query = search.value.trim().toLowerCase();
      const items = store.items.filter((item) => !query || `${item.original_name} ${item.alt} ${item.caption} ${item.folder}`.toLowerCase().includes(query));
      grid.replaceChildren(...items.map((item) => {
        let tile = tiles.get(item.id);
        if (!tile) {
          tile = button('', () => {
            const index = chosen.indexOf(item.id);
            if (index >= 0) chosen.splice(index, 1);
            else {
              if (!multiple) chosen.length = 0;
              chosen.push(item.id);
            }
            render();
          }, 'picker-tile');
          tile.append(el('img', { src: item.thumb ?? '', alt: '', loading: 'lazy', decoding: 'async' }), el('span', { textContent: item.original_name }));
          tiles.set(item.id, tile);
        }
        tile.setAttribute('aria-pressed', String(chosen.includes(item.id)));
        return tile;
      }));
      if (!items.length) grid.append(el('p', { className: 'hint', textContent: !store.loaded ? 'Loading your photos…' : query ? 'No photos match that search.' : 'No photos yet. Upload one to start.' }));
      add.disabled = !chosen.length;
      add.textContent = chosen.length ? `Add ${plural(chosen.length, 'photo')}` : 'Add';
    };
    const uploadFiles = async (files: File[]) => {
      if (!files.length) return;
      const jobs = createJobs(multiple ? files : files.slice(0, 1));
      say(status, `Uploading ${plural(jobs.length, 'photo')}…`);
      await runJobs(jobs, { publish: false }, () => undefined);
      const done = jobs.flatMap((job) => job.item ? [job.item.id] : []);
      if (!multiple && done.length) chosen.length = 0;
      for (const id of done) if (!chosen.includes(id)) chosen.push(id);
      const failed = jobs.find((job) => job.state === 'failed');
      say(status, failed ? `${failed.file.name}: ${failed.error}` : 'Uploaded and selected.', Boolean(failed));
      render();
    };

    search.addEventListener('input', render);
    file.addEventListener('change', () => { void uploadFiles(imageFiles(file.files)); file.value = ''; });
    acceptDrops(dialog, (files) => void uploadFiles(files));
    store.addEventListener('change', render);
    dialog.addEventListener('close', () => {
      store.removeEventListener('change', render);
      dialog.remove();
      resolve(accepted ? chosen.flatMap((id) => store.get(id) ?? []) : []);
    });
    dialog.append(
      el('div', { className: 'sheet-head' }, heading, button('Close', () => dialog.close())),
      el('div', { className: 'picker-tools' }, search, upload), status, grid,
      el('div', { className: 'sheet-foot' }, add),
    );
    document.body.append(dialog);
    render();
    dialog.showModal();
    search.focus();
    store.load().catch((error) => say(status, errorText(error, 'Could not load your photos.'), true));
  });
}
