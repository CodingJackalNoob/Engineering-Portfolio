import { guardUnsaved } from './dom';
import { api, errorText, formatBytes, store, type MediaItem } from './store';

const MAX_SOURCE_BYTES = 40 * 1024 * 1024;
const MAX_REQUEST_BYTES = 4 * 1024 * 1024;
/** Above this, shrinking in the browser is quicker than sending the original. */
const SHRINK_ABOVE_BYTES = 1.5 * 1024 * 1024;
const PARALLEL_UPLOADS = 3;
const SENDABLE = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif']);
export const FILE_ACCEPT = 'image/jpeg,image/png,image/webp,image/avif,image/heic,image/heif';

export type UploadJob = {
  key: string;
  file: File;
  preview: string;
  state: 'waiting' | 'uploading' | 'done' | 'failed';
  error: string;
  item?: MediaItem;
  duplicate?: boolean;
};

const canvasBlob = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

export async function prepare(file: File) {
  if (file.size > MAX_SOURCE_BYTES) throw new Error(`This file is ${formatBytes(file.size)}. The limit is ${formatBytes(MAX_SOURCE_BYTES)}.`);
  if (SENDABLE.has(file.type) && file.size <= SHRINK_ABOVE_BYTES) return file;

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    if (SENDABLE.has(file.type) && file.size <= MAX_REQUEST_BYTES) return file;
    throw new Error('This browser cannot open that image. Export it as a JPEG and try again.');
  }
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser cannot resize images. Try a smaller copy.');
    // The site never shows an image wider than 2200px.
    for (const [size, quality] of [[2200, .92], [2000, .88], [1800, .84]]) {
      const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      let blob = await canvasBlob(canvas, 'image/webp', quality);
      if (blob?.type !== 'image/webp') {
        // Safari cannot write WebP. Its JPEG has no transparency, so only use it when the original will not fit.
        if (SENDABLE.has(file.type) && file.size <= MAX_REQUEST_BYTES) return file;
        blob = await canvasBlob(canvas, 'image/jpeg', quality);
      }
      if (blob && blob.size <= MAX_REQUEST_BYTES) return new File([blob], file.name, { type: blob.type });
    }
  } finally {
    bitmap.close();
  }
  throw new Error('This image is still too large after shrinking. Try a smaller copy.');
}

let running = 0;
const waiting: Array<() => void> = [];
async function withSlot<T>(run: () => Promise<T>) {
  if (running >= PARALLEL_UPLOADS) await new Promise<void>((resolve) => waiting.push(resolve));
  else running += 1;
  try {
    return await run();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  }
}

let active = 0;
guardUnsaved(() => active > 0);

export function imageFiles(list: DataTransfer | FileList | null | undefined) {
  const files = [...(list instanceof DataTransfer ? list.files : list ?? [])]
    .filter((file) => file.type.startsWith('image/') || /\.(heic|heif)$/i.test(file.name));
  return files.filter((file, index) => files.findIndex((other) => other.name === file.name && other.size === file.size && other.lastModified === file.lastModified) === index);
}

export const createJobs = (files: File[]): UploadJob[] => files.map((file) => ({
  key: crypto.randomUUID(), file, preview: URL.createObjectURL(file), state: 'waiting', error: '',
}));

/** Uploads a few at a time. Resolves with each job settled; failures stay on the job so they can be retried. */
export async function runJobs(jobs: UploadJob[], options: { publish: boolean; folder?: string }, onChange: () => void) {
  active += 1;
  try {
    await Promise.all(jobs.map((job) => withSlot(async () => {
      job.state = 'uploading';
      job.error = '';
      onChange();
      try {
        const payload = new FormData();
        payload.set('file', await prepare(job.file));
        payload.set('alt', '');
        payload.set('caption', '');
        payload.set('folder', options.folder ?? '');
        payload.set('publish', String(options.publish));
        const result = await api<{ item: Omit<MediaItem, 'uses'>; duplicate?: boolean }>('/api/admin/media/', { method: 'POST', body: payload });
        job.item = { ...result.item, uses: store.get(result.item.id)?.uses ?? [] };
        job.duplicate = result.duplicate;
        job.state = 'done';
        URL.revokeObjectURL(job.preview);
        store.put([result.item]);
      } catch (error) {
        job.state = 'failed';
        job.error = errorText(error, 'The upload failed.');
      }
      onChange();
    })));
  } finally {
    active -= 1;
  }
  return jobs;
}

/** Makes an element accept dropped image files, with a highlight while they are over it. */
export function acceptDrops(element: HTMLElement, onFiles: (files: File[]) => void) {
  let depth = 0;
  const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files');
  element.addEventListener('dragenter', (event) => { if (hasFiles(event)) { event.preventDefault(); depth += 1; element.classList.add('is-dropping'); } });
  element.addEventListener('dragover', (event) => { if (hasFiles(event)) { event.preventDefault(); event.dataTransfer!.dropEffect = 'copy'; } });
  element.addEventListener('dragleave', (event) => { if (hasFiles(event)) { depth = Math.max(0, depth - 1); if (!depth) element.classList.remove('is-dropping'); } });
  element.addEventListener('drop', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    depth = 0;
    element.classList.remove('is-dropping');
    onFiles(imageFiles(event.dataTransfer));
  });
}

// A drop that misses its target would otherwise replace the dashboard with the image file.
for (const type of ['dragover', 'drop'] as const) {
  window.addEventListener(type, (event) => { if (event.dataTransfer?.types.includes('Files')) event.preventDefault(); });
}
