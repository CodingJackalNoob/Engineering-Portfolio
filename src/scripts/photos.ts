/** The About page's hanging photos and its looping row of postcards. */
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

export function initPhotoWall(signal: AbortSignal) {
  const wall = document.querySelector<HTMLElement>('[data-photo-wall]');
  if (!wall || reducedMotion.matches) return;
  const prints = [...wall.querySelectorAll<HTMLElement>('[data-print]')];
  const swing = (print: HTMLElement | undefined, degrees: number) => {
    if (!print || print.classList.contains('is-swinging')) return;
    print.style.setProperty('--kick', `${degrees.toFixed(1)}deg`);
    print.classList.add('is-swinging');
  };
  prints.forEach((print, index) => {
    // Pushed the way the pointer was travelling; the cable passes a little on to each side.
    print.addEventListener('pointerenter', (event) => {
      const way = event.movementX < 0 ? 1 : -1;
      swing(print, way * Math.min(11, 6 + Math.abs(event.movementX) * 0.25));
      for (const near of [prints[index - 1], prints[index + 1]]) if (near?.parentElement?.parentElement === print.parentElement?.parentElement) swing(near, way * 2.2);
    }, { signal });
    print.addEventListener('animationend', () => print.classList.remove('is-swinging'), { signal });
  });
}

export function initPostcards(signal: AbortSignal) {
  const root = document.querySelector<HTMLElement>('[data-postcards]');
  const track = root?.querySelector<HTMLElement>('[data-postcard-track]');
  const view = track?.parentElement;
  if (!root || !track || !view) return;
  const cards = [...track.querySelectorAll<HTMLButtonElement>('[data-postcard]')];
  const pause = root.querySelector<HTMLButtonElement>('[data-postcards-pause]')!;

  const SPEED = 42; // px per second
  let loop = 1;
  let x = 0;
  let speed = 0;
  let glide: number | null = null;
  let visible = false;
  let hovering = false;
  let stopped = false;
  let frame = 0;
  let last = 0;
  let drag: { x: number; from: number; time: number; moved: boolean } | null = null;
  let suppressClick = false;

  const place = () => { track.style.transform = `translate3d(${(-x).toFixed(2)}px,0,0)`; };
  // Stay around the middle set. Skipped while a card is held, or that card would jump away.
  const wrap = () => { x = loop / 2 + ((((x - loop / 2) % loop) + loop) % loop); };
  const flipped = () => cards.some((card) => card.getAttribute('aria-pressed') === 'true');
  const tick = (now: number) => {
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    if (!drag) {
      const held = flipped() || track.querySelector(':focus-visible') !== null;
      const resting = held || hovering || stopped || reducedMotion.matches;
      if (!held && glide === null) wrap();
      if (glide !== null) {
        x += (glide - x) * (1 - Math.exp(-dt * 9));
        if (Math.abs(glide - x) < 0.3) glide = null;
        speed = 0;
      } else {
        // Eases into and out of every stop, and lets a flick run down.
        speed += ((resting ? 0 : SPEED) - speed) * (1 - Math.exp(-dt * 3.2));
        x += speed * dt;
      }
      place();
      if (resting && glide === null && Math.abs(speed) < 0.5) { frame = 0; return; }
    }
    frame = visible ? requestAnimationFrame(tick) : 0;
  };
  const wake = () => { if (!frame && visible) { last = performance.now(); frame = requestAnimationFrame(tick); } };

  const turn = (card: HTMLButtonElement, over: boolean) => {
    card.setAttribute('aria-pressed', String(over));
    // Screen readers get only the side that is showing.
    card.querySelector('.postcard-front')!.setAttribute('aria-hidden', String(over));
    card.querySelector('.postcard-back')!.setAttribute('aria-hidden', String(!over));
  };
  cards.forEach((card) => turn(card, false));

  const bringIn = (card: HTMLElement) => {
    const box = card.getBoundingClientRect();
    const port = view.getBoundingClientRect();
    const edge = Math.min(24, port.width * 0.05);
    const over = box.right > port.right - edge ? box.right - port.right + edge : box.left < port.left + edge ? box.left - port.left - edge : 0;
    if (over) glide = Math.max(0, x + over);
    wake();
  };

  document.addEventListener('click', (event) => {
    const card = (event.target as Element).closest<HTMLButtonElement>('[data-postcard]');
    if (card && suppressClick) return;
    const over = card?.getAttribute('aria-pressed') !== 'true';
    cards.forEach((item) => { if (item !== card && item.getAttribute('aria-pressed') === 'true') turn(item, false); });
    if (card) { turn(card, over); if (over) bringIn(card); }
    wake();
  }, { signal });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { cards.forEach((card) => turn(card, false)); wake(); }
  }, { signal });
  pause.addEventListener('click', () => {
    stopped = !stopped;
    pause.setAttribute('aria-pressed', String(stopped));
    pause.textContent = stopped ? 'Resume postcards' : 'Pause postcards';
    wake();
  }, { signal });
  track.addEventListener('focusin', (event) => {
    const card = event.target as HTMLElement;
    if (card.matches(':focus-visible')) bringIn(card);
  }, { signal });
  track.addEventListener('focusout', wake, { signal });

  view.addEventListener('pointerenter', (event) => { if (event.pointerType === 'mouse') { hovering = true; wake(); } }, { signal });
  view.addEventListener('pointerleave', () => { hovering = false; wake(); }, { signal });
  view.addEventListener('pointerdown', (event) => {
    if (event.button) return;
    suppressClick = false;
    glide = null;
    drag = { x: event.clientX, from: event.clientX, time: event.timeStamp, moved: false };
    speed = 0;
    wake();
  }, { signal });
  view.addEventListener('pointermove', (event) => {
    if (!drag) return;
    // Below this it is still a click on a card.
    if (!drag.moved && Math.abs(event.clientX - drag.from) < 7) return;
    if (!drag.moved) {
      drag.moved = true;
      view.setPointerCapture(event.pointerId);
      cards.forEach((card) => turn(card, false));
    }
    const delta = drag.x - event.clientX;
    x += delta;
    speed = speed * 0.6 + (delta / Math.max(0.001, (event.timeStamp - drag.time) / 1000)) * 0.4;
    drag.x = event.clientX;
    drag.time = event.timeStamp;
    wrap();
    place();
  }, { signal });
  const release = (event: PointerEvent) => {
    if (!drag) return;
    // The browser sends the click straight after this; anything later is a new one.
    suppressClick = drag.moved;
    window.setTimeout(() => { suppressClick = false; });
    speed = drag.moved && event.timeStamp - drag.time < 90 ? Math.max(-2400, Math.min(2400, speed)) : 0;
    drag = null;
    wake();
  };
  window.addEventListener('pointerup', release, { signal });
  window.addEventListener('pointercancel', release, { signal });

  const resize = new ResizeObserver(() => { loop = track.scrollWidth / 3 || 1; if (!flipped()) wrap(); place(); });
  resize.observe(track);
  const seen = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; wake(); });
  seen.observe(view);
  signal.addEventListener('abort', () => { resize.disconnect(); seen.disconnect(); cancelAnimationFrame(frame); });
}
