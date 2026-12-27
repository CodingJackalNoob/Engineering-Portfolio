/**
 * The page's drivetrain. One number, `turn` (in teeth passed at the pitch line),
 * moves every gear, rack and the globe, so meshed teeth can never drift apart.
 * Scrolling and dragging add speed; friction takes it away. At rest nothing runs.
 */
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

type Follower = (turn: number) => void;
type Bound = { element: Element; visible: boolean; apply: Follower };

let turn = 0;
let speed = 0;
let frame = 0;
let last = 0;
let lastScroll = 0;
let dragging = false;
let bound: Bound[] = [];
let observer: IntersectionObserver | undefined;
const TEETH_PER_PIXEL = 0.013;
const FRICTION = 2.1;
/** Constant drag (teeth/s²), so the train stops cleanly instead of creeping. */
const DRAG = 1.6;

function tick(now: number) {
  const dt = Math.min((now - last) / 1000 || 1 / 60, 0.05);
  last = now;
  const scrolled = window.scrollY - lastScroll;
  lastScroll = window.scrollY;
  if (!dragging) {
    // Ease towards the scroll speed, then coast.
    const wanted = (scrolled * TEETH_PER_PIXEL) / dt;
    if (Math.abs(wanted) > Math.abs(speed) || wanted * speed < 0) speed += (wanted - speed) * (1 - Math.exp(-dt * 9));
    speed *= Math.exp(-dt * FRICTION);
    speed -= Math.sign(speed) * Math.min(Math.abs(speed), DRAG * dt);
    speed = Math.max(-45, Math.min(45, speed));
    turn += speed * dt;
  }
  for (const item of bound) if (item.visible) item.apply(turn);
  if (!dragging && Math.abs(speed) < 0.02 && !scrolled) { speed = 0; frame = 0; return; }
  frame = requestAnimationFrame(tick);
}

function wake() {
  if (frame || reducedMotion.matches || document.hidden) return;
  last = performance.now();
  frame = requestAnimationFrame(tick);
}

export function impulse(amount: number) {
  if (reducedMotion.matches) return;
  speed = Math.max(-45, Math.min(45, speed + amount));
  wake();
}

/** Turn the whole train by hand. Call `letGo` afterwards so it coasts. */
export function push(delta: number, seconds: number) {
  dragging = true;
  turn += delta;
  speed = speed * 0.7 + (delta / Math.max(seconds, 0.001)) * 0.3;
  if (reducedMotion.matches) for (const item of bound) item.apply(turn);
  wake();
}
export function letGo() { dragging = false; }

/** Follow the drivetrain while `element` is on screen. */
export function follow(element: Element, apply: Follower) {
  const item: Bound = { element, visible: true, apply };
  bound.push(item);
  observer?.observe(element);
  apply(turn);
}

function gearFollower(gear: SVGElement): Follower {
  const teeth = Number(gear.dataset.gear);
  const phase = Number(gear.dataset.phase);
  const step = (Number(gear.dataset.direction) * 360) / teeth;
  return (value) => { gear.style.transform = `rotate(${(phase + (value * step) % 360).toFixed(3)}deg)`; };
}

function rackFollower(rack: HTMLElement, signal: AbortSignal): Follower {
  const strip = rack.firstElementChild as SVGElement;
  const pinion = rack.dataset.rack ? document.querySelector<SVGElement>(`#${rack.dataset.rack} .gear`) : null;
  let pitch = 1;
  let centre = 0;
  const measure = () => {
    const left = rack.getBoundingClientRect().left;
    pitch = (rack.clientHeight / 4) * Math.PI;
    // The hub label's centre is stable while the gear itself rotates.
    const box = pinion?.parentElement?.getBoundingClientRect();
    centre = box ? box.left - left + box.width / 2 : 0;
  };
  const teeth = Number(pinion?.dataset.gear ?? 14);
  const phase = Number(pinion?.dataset.phase ?? 0);
  const direction = Number(pinion?.dataset.direction ?? 1);
  const apply: Follower = (value) => {
    // Teeth between straight down (90deg) and the pinion's current rotation.
    const offset = ((90 - phase) * teeth) / 360 - direction * value;
    const shift = (((centre + offset * pitch) % pitch) + pitch) % pitch;
    strip.style.transform = `translate3d(${(shift - pitch).toFixed(2)}px,0,0)`;
  };
  measure();
  const resize = new ResizeObserver(() => { measure(); apply(turn); });
  resize.observe(rack);
  signal.addEventListener('abort', () => resize.disconnect());
  return apply;
}

function enableDragging(signal: AbortSignal) {
  document.querySelectorAll<HTMLElement>('[data-crank]').forEach((crank) => {
    const gear = crank.querySelector<SVGElement>('.gear');
    if (!gear || reducedMotion.matches) return;
    const perDegree = Number(gear.dataset.gear) / 360 * Number(gear.dataset.direction);
    let previous = 0;
    let previousTime = 0;
    const angle = (event: PointerEvent) => {
      const box = crank.getBoundingClientRect();
      return Math.atan2(event.clientY - box.top - box.height / 2, event.clientX - box.left - box.width / 2) * 180 / Math.PI;
    };
    crank.addEventListener('pointerdown', (event) => {
      if (event.button) return;
      dragging = true; speed = 0;
      previous = angle(event); previousTime = event.timeStamp;
      crank.setPointerCapture(event.pointerId);
      wake();
    }, { signal });
    crank.addEventListener('pointermove', (event) => {
      if (!dragging || !crank.hasPointerCapture(event.pointerId)) return;
      const next = angle(event);
      const delta = ((next - previous + 540) % 360) - 180;
      push(delta * perDegree, (event.timeStamp - previousTime) / 1000);
      previous = next; previousTime = event.timeStamp;
    }, { signal });
    crank.addEventListener('pointerup', letGo, { signal });
    crank.addEventListener('pointercancel', letGo, { signal });
    crank.addEventListener('lostpointercapture', letGo, { signal });
  });
}

export function initDrive(signal: AbortSignal) {
  bound = [];
  dragging = false;
  lastScroll = window.scrollY;
  observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const item = bound.find(({ element }) => element === entry.target);
      if (!item) continue;
      item.visible = entry.isIntersecting;
      if (item.visible) item.apply(turn);
    }
  }, { rootMargin: '80px' });
  document.querySelectorAll<SVGElement>('.gear').forEach((gear) => follow(gear, gearFollower(gear)));
  document.querySelectorAll<HTMLElement>('[data-rack]').forEach((rack) => follow(rack, rackFollower(rack, signal)));
  enableDragging(signal);
  window.addEventListener('scroll', wake, { passive: true, signal });
  document.addEventListener('visibilitychange', wake, { signal });
  document.querySelectorAll('[data-nudge]').forEach((item) => item.addEventListener('pointerenter', () => impulse(5), { signal }));
  signal.addEventListener('abort', () => { cancelAnimationFrame(frame); frame = 0; observer?.disconnect(); });
  // The train spins up as the page arrives, then coasts to a stop.
  if (document.querySelector('[data-train]')) impulse(22);
}
