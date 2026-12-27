import { gmailApp } from '../lib/gmail';
/**
 * All public-page behaviour. Module scripts run once per visit, while Astro's
 * ClientRouter replaces the DOM on every navigation, so everything that binds to
 * page elements is (re)initialised on `astro:page-load` and torn down before swap.
 */
import Lenis from 'lenis';
import { tourTravel } from '../lib/tours/scroll';
import { initDrive } from './drive';
import { initPhotoWall, initPostcards } from './photos';

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let page = new AbortController();

// One smooth-scroll instance for the whole visit.
const lenis = reducedMotion.matches ? null : new Lenis({ autoRaf: true, lerp: 0.11, anchors: { offset: -90 } });

const updateChrome = () => {
  document.querySelector('.site-header')?.classList.toggle('is-scrolled', window.scrollY > 12);
  const bar = document.querySelector<HTMLElement>('.reading-progress span');
  if (!bar) return;
  const max = document.documentElement.scrollHeight - window.innerHeight;
  bar.style.transform = `scaleX(${max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0})`;
};

function setMenu(open: boolean) {
  document.querySelector('.menu-toggle')?.setAttribute('aria-expanded', String(open));
  document.querySelector('#primary-nav')?.classList.toggle('is-open', open);
}

// ---- Image lightbox ----------------------------------------------------------
let lightboxIndex = 0;

function showImage(dialog: HTMLDialogElement, index: number) {
  const triggers = [...document.querySelectorAll<HTMLElement>('[data-gallery-open]')];
  if (!triggers.length) return;
  lightboxIndex = (index + triggers.length) % triggers.length;
  const { imageSrc, imageAlt = '', imageCaption = '' } = triggers[lightboxIndex].dataset;
  const image = dialog.querySelector<HTMLImageElement>('[data-lightbox-image]');
  if (!image || !imageSrc) return;
  image.src = imageSrc;
  image.alt = imageAlt;
  dialog.querySelector('[data-lightbox-caption]')!.textContent = imageCaption;
  dialog.querySelector('[data-lightbox-count]')!.textContent = `${lightboxIndex + 1} / ${triggers.length}`;
  for (const button of dialog.querySelectorAll<HTMLButtonElement>('[data-lightbox-previous],[data-lightbox-next]')) button.disabled = triggers.length < 2;
}

// ---- Category filters and journal search -------------------------------------
function applyFilters() {
  const category = document.querySelector<HTMLElement>('[data-filter][aria-pressed="true"]')?.dataset.filter ?? 'All';
  const query = document.querySelector<HTMLInputElement>('[data-search-input]')?.value.trim().toLowerCase() ?? '';
  let shown = 0;
  for (const item of document.querySelectorAll<HTMLElement>('[data-category]')) {
    item.hidden = !((category === 'All' || item.dataset.category === category) && (!query || item.dataset.search?.includes(query)));
    if (!item.hidden) shown += 1;
  }
  const empty = document.querySelector<HTMLElement>('[data-filter-empty]');
  if (empty) empty.hidden = shown > 0;
}

// ---- Delegated events (bound once) -------------------------------------------
document.addEventListener('click', (event) => {
  if (!(event.target instanceof Element)) return;
  const target = event.target;
  const toggle = target.closest('.menu-toggle');
  if (toggle) return setMenu(toggle.getAttribute('aria-expanded') !== 'true');
  if (target.closest('#primary-nav a')) setMenu(false);

  const filter = target.closest<HTMLElement>('[data-filter]');
  if (filter) {
    document.querySelectorAll('[data-filter]').forEach((item) => item.setAttribute('aria-pressed', String(item === filter)));
    applyFilters();
    return;
  }

  const motionToggle = target.closest<HTMLButtonElement>('[data-photo-motion-toggle]');
  if (motionToggle) {
    const paused = document.querySelector('#photo-track')?.classList.toggle('is-paused') ?? false;
    motionToggle.setAttribute('aria-pressed', String(paused));
    motionToggle.textContent = paused ? 'Resume photos' : 'Pause photos';
    return;
  }

  const dot = target.closest<HTMLElement>('[data-tour-dot]');
  if (dot) {
    const section = dot.closest<HTMLElement>('[data-tour]')!;
    const count = section.querySelectorAll('[data-tour-dot]').length;
    const top = section.getBoundingClientRect().top + window.scrollY + tourTravel(section) * (Number(dot.dataset.tourDot) / (count - 1));
    if (lenis) {
      // The walkthrough lengthens the page when it starts; without this the jump stops at the old end.
      lenis.resize();
      lenis.scrollTo(top, { duration: 1.2 });
    } else window.scrollTo({ top });
    return;
  }

  const dialog = document.querySelector<HTMLDialogElement>('[data-image-lightbox]');
  if (!dialog) return;
  const trigger = target.closest<HTMLElement>('[data-gallery-open]');
  if (trigger) {
    showImage(dialog, [...document.querySelectorAll('[data-gallery-open]')].indexOf(trigger));
    if (!dialog.open) { dialog.showModal(); lenis?.stop(); }
    return;
  }
  if (target === dialog || target.closest('[data-lightbox-close]')) dialog.close();
  if (target.closest('[data-lightbox-previous]')) showImage(dialog, lightboxIndex - 1);
  if (target.closest('[data-lightbox-next]')) showImage(dialog, lightboxIndex + 1);
});

document.addEventListener('input', (event) => {
  if (event.target instanceof Element && event.target.matches('[data-search-input]')) applyFilters();
});

document.addEventListener('keydown', (event) => {
  const dialog = document.querySelector<HTMLDialogElement>('[data-image-lightbox]');
  if (dialog?.open) {
    if (event.key === 'ArrowLeft') showImage(dialog, lightboxIndex - 1);
    if (event.key === 'ArrowRight') showImage(dialog, lightboxIndex + 1);
    return;
  }
  const toggle = document.querySelector<HTMLButtonElement>('.menu-toggle');
  if (event.key === 'Escape' && toggle?.getAttribute('aria-expanded') === 'true') { setMenu(false); toggle.focus(); }
});

// `close` covers every way out (button, backdrop, Escape). It doesn't bubble, so capture it.
document.addEventListener('close', () => lenis?.start(), true);
window.addEventListener('scroll', updateChrome, { passive: true });

// ---- Per-page setup ----------------------------------------------------------
function initReveals(signal: AbortSignal) {
  if (reducedMotion.matches) return;
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.remove('is-waiting');
      observer.unobserve(entry.target);
    }
  }, { rootMargin: '0px 0px -6% 0px' });
  // Only hide what is below the fold, so content never flashes or depends on JS.
  for (const item of document.querySelectorAll('.reveal')) {
    if (item.getBoundingClientRect().top < window.innerHeight) continue;
    item.classList.add('is-waiting');
    observer.observe(item);
  }
  signal.addEventListener('abort', () => observer.disconnect());
}

/** Pulls a model's layers apart as it scrolls up the screen, and back together on the way down. */
function initExploded(signal: AbortSignal) {
  for (const stage of document.querySelectorAll<HTMLElement>('[data-exploded]')) {
    const layers = [...stage.querySelectorAll<HTMLElement>('[data-lift]')];
    const update = () => {
      const box = stage.getBoundingClientRect();
      if (box.bottom < 0 || box.top > window.innerHeight) return;
      const raw = (window.innerHeight * 0.92 - (box.top + box.height / 2)) / (window.innerHeight * 0.5);
      const t = Math.min(1, Math.max(0, raw));
      const open = t * t * (3 - 2 * t);
      for (const layer of layers) layer.style.transform = `translate3d(0,${(-Number(layer.dataset.lift) * open * box.width).toFixed(1)}px,0)`;
    };
    update();
    if (reducedMotion.matches) continue;
    window.addEventListener('scroll', update, { passive: true, signal });
    window.addEventListener('resize', update, { passive: true, signal });
  }
}

function initTours(signal: AbortSignal) {
  const globe = document.querySelector<HTMLElement>('[data-project-globe]');
  if (globe) void import('./project-globe').then(({ mountGlobe }) => { if (!signal.aborted) mountGlobe(globe, signal); });
  for (const section of document.querySelectorAll<HTMLElement>('[data-tour]')) {
    // three.js is only downloaded on pages that have a tour.
    import('./tour')
      .then(({ mountTour }) => mountTour(section, signal))
      .then((cleanup) => {
        if (!cleanup) return;
        if (signal.aborted) cleanup();
        else signal.addEventListener('abort', cleanup);
      })
      // Without WebGL the steps stay readable as a plain list.
      .catch((error) => console.warn('3D walkthrough unavailable:', error));
  }
}

document.addEventListener('astro:page-load', () => {
  page.abort();
  page = new AbortController();
  lenis?.start();
  lenis?.resize();
  initDrive(page.signal);
  initReveals(page.signal);
  initExploded(page.signal);
  initPhotoWall(page.signal);
  initPostcards(page.signal);
  initTours(page.signal);
  updateChrome();
});
document.addEventListener('astro:before-swap', () => page.abort());
// Stop the previous page's scroll momentum from carrying into the new one.
document.addEventListener('astro:after-swap', () => lenis?.scrollTo(window.scrollY, { immediate: true, force: true }));

// Phones open the Gmail app; computers follow the link to Gmail in a new tab.
document.addEventListener('click', (event) => {
  const link = (event.target as Element | null)?.closest<HTMLAnchorElement>('a[data-gmail]');
  const app = link && gmailApp(link.dataset.gmail!, navigator.userAgent, navigator.maxTouchPoints);
  if (!app) return;
  event.preventDefault();
  window.location.href = app;
});
