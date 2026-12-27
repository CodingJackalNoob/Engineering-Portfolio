import { button, debounce, el, guardUnsaved, say } from './dom';
import { pickImages } from './picker';
import { queueSiteUpdate } from './site-update';
import { api, errorText, isPublic, plural, sendJson, store, type Destination, type MediaItem } from './store';
import { acceptDrops, createJobs, FILE_ACCEPT, imageFiles, runJobs } from './upload';

type Photo = {
  mediaId: string;
  alt: string;
  caption: string;
  focalX: number;
  focalY: number;
  displaySettings: Record<string, unknown>;
  media: Pick<MediaItem, 'id' | 'original_name' | 'thumb' | 'url' | 'bucket'>;
};
type SavedPhoto = {
  owner_id: string; field_key: string; media_id: string; alt: string; caption: string;
  focal_x: number | string; focal_y: number | string; display_settings: Record<string, unknown> | null; media?: Photo['media'];
};

const LIMIT = 80;
const REORDER_TYPE = 'application/x-photo-order';

/** One place on the site that holds photos. Every change saves itself. */
export class PhotoSlot {
  readonly ownerType: string;
  readonly fieldKey: string;
  readonly multiple: boolean;
  private readonly hasTitles: boolean;
  private readonly strip: HTMLElement;
  private readonly editor: HTMLElement;
  private readonly status: HTMLElement;
  private readonly label: string;
  ownerId: string;
  private photos: Photo[] = [];
  private open: Photo | null = null;
  private dirty = false;
  private ready = false;
  private uploading = 0;
  private dragged: Photo | null = null;
  private saving: Promise<boolean> | null = null;
  private saveSoon = debounce(() => void this.save(), 700);

  constructor(readonly root: HTMLElement) {
    const data = root.dataset;
    this.ownerType = data.ownerType ?? '';
    this.ownerId = data.ownerId ?? '';
    this.fieldKey = data.fieldKey ?? '';
    this.multiple = data.multiple === 'true';
    this.hasTitles = data.titles === 'true';
    this.label = data.label ?? '';
    this.strip = root.querySelector('[data-slot-strip]')!;
    this.editor = root.querySelector('[data-slot-editor]')!;
    this.status = root.querySelector('[data-slot-status]')!;
    root.querySelector('[data-slot-pick]')?.addEventListener('click', async () => {
      const picked = await pickImages({ multiple: this.multiple, title: this.label });
      if (picked.length) this.add(picked);
    });
    const file = root.querySelector<HTMLInputElement>('input[type=file]');
    if (file) {
      file.accept = FILE_ACCEPT;
      file.addEventListener('change', () => { void this.upload(imageFiles(file.files)); file.value = ''; });
    }
    acceptDrops(root, (files) => void this.upload(files));
    guardUnsaved(() => Boolean(this.ownerId) && (this.dirty || Boolean(this.saving)));
    store.beforePlace.push(() => this.settle());
    this.render();
  }

  get hasUnsaved() { return this.dirty; }

  /** Points the field at another record. Photos added before a new record is saved are kept for it. */
  setOwner(ownerId: string) {
    this.saveSoon.cancel();
    this.ownerId = ownerId;
    this.photos = [];
    this.open = null;
    this.dirty = false;
    this.ready = !ownerId;
    this.render();
    say(this.status, ownerId ? 'Loading…' : '');
  }

  /** Called once a new record has an id, so anything added early can be saved. */
  adopt(ownerId: string) {
    if (this.ownerId === ownerId) return;
    this.ownerId = ownerId;
    if (this.dirty) void this.save();
  }

  show(rows: SavedPhoto[]) {
    if (this.dirty || this.saving) return;
    const openId = this.open?.mediaId;
    this.photos = rows.filter((row) => row.field_key === this.fieldKey && row.media).map((row) => ({
      mediaId: row.media_id, alt: row.alt, caption: row.caption, focalX: Number(row.focal_x), focalY: Number(row.focal_y),
      displaySettings: row.display_settings ?? {}, media: row.media!,
    }));
    this.open = this.photos.find((photo) => photo.mediaId === openId) ?? null;
    this.ready = true;
    say(this.status, '');
    this.render();
  }

  fail(message: string) { say(this.status, message, true); }

  private changed() {
    this.dirty = true;
    this.render();
    void this.save();
  }

  private add(items: Photo['media'][]) {
    if (!this.ready) { this.fail('Still loading what is here. Try again in a moment.'); return; }
    const present = new Set(this.photos.map((photo) => photo.mediaId));
    const fresh = items.filter((item) => !this.multiple || !present.has(item.id));
    if (!fresh.length) { say(this.status, 'Those photos are already here.'); return; }
    if (this.multiple && this.photos.length + fresh.length > LIMIT) { this.fail(`This holds up to ${LIMIT} photos. Remove some first.`); return; }
    const added = fresh.map((media): Photo => {
      const known = store.get(media.id);
      return { mediaId: media.id, alt: known?.alt ?? '', caption: known?.caption ?? '', focalX: .5, focalY: .5, displaySettings: {}, media };
    });
    this.photos = this.multiple ? [...this.photos, ...added] : added.slice(0, 1);
    this.open = null;
    this.changed();
  }

  private async upload(files: File[]) {
    if (!files.length) return;
    const owner = this.ownerId;
    const chosen = this.multiple ? files : files.slice(0, 1);
    const jobs = createJobs(chosen);
    const report = () => {
      const done = jobs.filter((job) => job.state === 'done' || job.state === 'failed').length;
      say(this.status, `Uploading ${Math.min(done + 1, jobs.length)} of ${jobs.length}…`);
    };
    this.uploading += jobs.length;
    this.render();
    report();
    await runJobs(jobs, { publish: this.ownerType === 'page' }, report);
    this.uploading -= jobs.length;
    const items = jobs.flatMap((job) => job.item ? [job.item] : []);
    const failed = jobs.filter((job) => job.state === 'failed');
    if (this.ownerId !== owner && owner) {
      // The editor moved to another record while these were uploading.
      this.render();
      return;
    }
    if (items.length) this.add(items);
    else this.render();
    if (failed.length) this.fail(`${plural(failed.length, 'photo')} did not upload. ${failed[0].file.name}: ${failed[0].error}`);
    else if (files.length > chosen.length) say(this.status, 'This holds one photo, so only the first was used.');
  }

  /** Waits until nothing is left to save. */
  async settle() {
    while (this.ownerId && (this.dirty || this.saving)) {
      if (!await this.save()) return false;
    }
    return true;
  }

  save(): Promise<boolean> {
    this.saveSoon.cancel();
    if (!this.ownerId) {
      say(this.status, 'These will be saved with the draft.');
      return Promise.resolve(false);
    }
    this.saving ??= this.send().finally(() => { this.saving = null; });
    return this.saving;
  }

  private async send() {
    const { ownerType, ownerId, fieldKey } = this;
    try {
      let live = false;
      while (this.dirty && this.ownerId === ownerId) {
        this.dirty = false;
        say(this.status, 'Saving…');
        const items = this.photos.map(({ media: _media, ...photo }) => photo);
        const result = await sendJson<{ live: boolean }>('/api/admin/media-assignments/', 'PUT', { ownerType, ownerId, fieldKey, items, deploy: false });
        live ||= result.live;
        store.setPlaced(ownerType, ownerId, fieldKey, items.map((item) => item.mediaId));
      }
      if (this.ownerId === ownerId) say(this.status, 'Saved');
      if (live) {
        queueSiteUpdate();
        // Saving moves private images to the public library, which changes their address.
        if (this.photos.some((photo) => !isPublic(store.get(photo.mediaId) ?? photo.media))) void store.load().catch(() => undefined);
      }
      return true;
    } catch (error) {
      if (this.ownerId === ownerId) {
        this.dirty = true;
        this.fail(`Not saved. ${errorText(error, '')} `);
        this.status.append(button('Try again', () => void this.save(), 'text-button'));
      }
      return false;
    }
  }

  private move(photo: Photo, to: number) {
    const from = this.photos.indexOf(photo);
    if (from < 0 || to < 0 || to >= this.photos.length || from === to) return;
    this.photos.splice(to, 0, ...this.photos.splice(from, 1));
    this.changed();
  }

  private render() {
    this.root.classList.toggle('is-empty', !this.photos.length && !this.uploading);
    this.strip.replaceChildren(
      ...this.photos.map((photo, index) => this.renderTile(photo, index)),
      ...Array.from({ length: this.uploading }, () => el('div', { className: 'slot-tile is-loading' })),
    );
    if (!this.photos.length && !this.uploading) this.strip.append(el('p', { className: 'hint', textContent: this.multiple ? 'Drop photos here.' : 'Drop a photo here.' }));
    this.renderEditor();
  }

  private renderTile(photo: Photo, index: number) {
    const name = String(photo.displaySettings.title || photo.alt || photo.media.original_name);
    const tile = button('', () => { this.open = this.open === photo ? null : photo; this.render(); }, 'slot-tile');
    tile.setAttribute('aria-label', `Edit photo ${index + 1}: ${name}`);
    tile.setAttribute('aria-expanded', String(this.open === photo));
    tile.classList.toggle('is-hidden', photo.displaySettings.visible === false);
    const image = el('img', { src: photo.media.thumb ?? '', alt: '', loading: 'lazy', decoding: 'async', draggable: false });
    image.style.objectPosition = `${photo.focalX * 100}% ${photo.focalY * 100}%`;
    tile.append(image);
    if (!this.multiple) return tile;
    tile.draggable = true;
    tile.addEventListener('dragstart', (event) => {
      this.dragged = photo;
      event.dataTransfer?.setData(REORDER_TYPE, '');
      if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
      tile.classList.add('is-dragging');
    });
    tile.addEventListener('dragend', () => { this.dragged = null; tile.classList.remove('is-dragging'); });
    tile.addEventListener('dragover', (event) => { if (this.dragged) { event.preventDefault(); tile.classList.toggle('is-target', this.dragged !== photo); } });
    tile.addEventListener('dragleave', () => tile.classList.remove('is-target'));
    tile.addEventListener('drop', (event) => {
      if (!this.dragged) return;
      event.preventDefault();
      this.move(this.dragged, this.photos.indexOf(photo));
    });
    return tile;
  }

  private renderEditor() {
    const photo = this.open;
    this.editor.hidden = !photo;
    if (!photo) { this.editor.replaceChildren(); return; }
    const index = this.photos.indexOf(photo);
    const typed = () => { this.dirty = true; if (this.ownerId) say(this.status, 'Saving…'); this.saveSoon(); };
    const text = (label: string, value: string, maxLength: number, set: (value: string) => void, help = '') => {
      const input = el('input', { value, maxLength });
      input.addEventListener('input', () => { set(input.value); typed(); });
      return el('label', {}, label, input, ...(help ? [el('small', { textContent: help })] : []));
    };

    const image = el('img', { src: photo.media.url ?? photo.media.thumb ?? '', alt: '' });
    const marker = el('span', { className: 'focus-marker' });
    const frame = el('div', { className: 'focus-frame', title: 'Click the part to keep in view' }, image, marker);
    const place = () => {
      marker.style.left = `${photo.focalX * 100}%`;
      marker.style.top = `${photo.focalY * 100}%`;
      const thumb = this.strip.children[index]?.querySelector('img');
      if (thumb) thumb.style.objectPosition = `${photo.focalX * 100}% ${photo.focalY * 100}%`;
    };
    const slider = (label: string, axis: 'focalX' | 'focalY') => {
      const input = el('input', { type: 'range', min: '0', max: '1', step: '0.01', value: String(photo[axis]) });
      input.setAttribute('aria-label', label);
      input.addEventListener('input', () => { photo[axis] = Number(input.value); place(); typed(); });
      return input;
    };
    const across = slider('Focus, left to right', 'focalX');
    const down = slider('Focus, top to bottom', 'focalY');
    frame.addEventListener('click', (event) => {
      const box = frame.getBoundingClientRect();
      const share = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 100) / 100;
      photo.focalX = share((event.clientX - box.left) / box.width);
      photo.focalY = share((event.clientY - box.top) / box.height);
      across.value = String(photo.focalX);
      down.value = String(photo.focalY);
      place();
      typed();
    });
    place();

    const fields = el('div', { className: 'slot-fields' });
    const settings = photo.displaySettings;
    if (this.hasTitles) {
      fields.append(
        text('Title', String(settings.title ?? ''), 120, (value) => { settings.title = value; }, 'What the photo is from.'),
        text('Date', String(settings.date ?? ''), 60, (value) => { settings.date = value; }),
      );
    }
    fields.append(
      text('Caption', photo.caption, 1000, (value) => { photo.caption = value; }),
      text('Description', photo.alt, 500, (value) => { photo.alt = value; }, 'Read aloud to people who cannot see the photo.'),
    );
    const actions = el('div', { className: 'button-row' });
    if (this.multiple) {
      const earlier = button('Move earlier', () => this.move(photo, index - 1));
      const later = button('Move later', () => this.move(photo, index + 1));
      earlier.disabled = index === 0;
      later.disabled = index === this.photos.length - 1;
      actions.append(earlier, later);
    }
    if (this.hasTitles) {
      const hidden = settings.visible === false;
      actions.append(button(hidden ? 'Show on site' : 'Hide from site', () => { settings.visible = hidden; this.changed(); }));
    }
    actions.append(
      button('Remove from here', () => { this.photos = this.photos.filter((item) => item !== photo); this.open = null; this.changed(); }, 'button small danger'),
      button('Done', () => { this.open = null; this.render(); }),
    );
    fields.append(actions);
    this.editor.replaceChildren(el('div', { className: 'focus-tools' }, frame, across, down, el('small', { textContent: 'Click the part to keep in view when the photo is cropped.' })), fields);
  }
}

const slots = [...document.querySelectorAll<HTMLElement>('[data-photo-slot]')].map((root) => new PhotoSlot(root));
export const recordSlots = slots.filter((slot) => slot.ownerType !== 'page');
const pageSlots = slots.filter((slot) => slot.ownerType === 'page');

/** Loads several fields with one request. */
export async function loadSlots(targets: PhotoSlot[], ownerType: string, ownerId = '') {
  if (!targets.length) return;
  try {
    const query = new URLSearchParams({ ownerType, ...(ownerId ? { ownerId } : {}) });
    const { items } = await api<{ items: SavedPhoto[] }>(`/api/admin/media-assignments/?${query}`);
    for (const slot of targets) {
      if (ownerId && slot.ownerId !== ownerId) continue;
      slot.show(items.filter((item) => item.owner_id === slot.ownerId));
    }
  } catch (error) {
    for (const slot of targets) if (!ownerId || slot.ownerId === ownerId) slot.fail(`Could not load these photos. ${errorText(error, '')}`);
  }
}

if (pageSlots.length) void loadSlots(pageSlots, 'page');
store.addEventListener('placed', (event) => {
  const destination = (event as CustomEvent<Destination>).detail;
  const match = slots.filter((slot) => slot.ownerType === destination.ownerType && slot.ownerId === destination.ownerId && slot.fieldKey === destination.fieldKey);
  void loadSlots(match, destination.ownerType, destination.ownerId);
});
