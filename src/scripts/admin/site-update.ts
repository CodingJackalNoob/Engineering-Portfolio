import { errorText, sendJson } from './store';

/** Photo edits save one by one; this starts a single site rebuild once they stop. */
const QUIET_MS = 20_000;
let timer = 0;
let bar: HTMLElement | null = null;

function render(text: string, action?: string, isError = false) {
  if (!bar) {
    bar = document.createElement('div');
    bar.className = 'site-update';
    bar.setAttribute('role', 'status');
    document.body.append(bar);
  }
  const label = document.createElement('span');
  label.textContent = text;
  bar.replaceChildren(label);
  bar.classList.toggle('is-error', isError);
  bar.hidden = false;
  if (action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = action;
    button.addEventListener('click', () => void rebuild());
    bar.append(button);
  }
}

async function rebuild() {
  window.clearTimeout(timer);
  timer = 0;
  render('Starting the site update…');
  try {
    await sendJson('/api/admin/deploy/', 'POST', {});
    if (timer) return;
    render('Updating the site. Your changes show in a minute or two.');
    window.setTimeout(() => { if (bar && !timer) bar.hidden = true; }, 8000);
  } catch (error) {
    render(`Your photos are saved, but the site did not update. ${errorText(error, '')}`, 'Try again', true);
  }
}

export function queueSiteUpdate() {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void rebuild(), QUIET_MS);
  render('Saved. The site updates when you finish.', 'Update now');
}

window.addEventListener('pagehide', () => {
  if (!timer) return;
  window.clearTimeout(timer);
  timer = 0;
  void fetch('/api/admin/deploy/', { method: 'POST', keepalive: true });
});
