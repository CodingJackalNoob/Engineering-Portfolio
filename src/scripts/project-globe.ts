/** The project globe: the last gear in the page's drivetrain, with a pin per project. */
import { follow, letGo, push } from './drive';

type GeoPoint = [number, number];
const TAU = Math.PI * 2;
const RADIANS = Math.PI / 180;
const RADIANS_PER_TOOTH = 0.05;

// Low resolution geographic silhouettes keep the globe lightweight while giving
// the blueprint sphere recognizable land masses. Coordinates are [latitude, longitude].
const landmasses: GeoPoint[][] = [
  [[72,-168],[67,-140],[58,-130],[54,-125],[48,-124],[42,-117],[32,-112],[24,-108],[18,-99],[20,-90],[27,-81],[32,-80],[38,-74],[45,-65],[52,-56],[60,-62],[66,-60],[72,-82],[76,-102],[72,-120]],
  [[60,-48],[52,-56],[47,-52],[50,-45],[58,-42],[64,-45]],
  [[12,-81],[8,-77],[2,-78],[-5,-81],[-12,-77],[-20,-70],[-28,-71],[-38,-66],[-52,-70],[-55,-64],[-48,-54],[-38,-49],[-22,-41],[-8,-35],[2,-45],[7,-53],[11,-62]],
  [[72,-12],[71,8],[68,24],[64,40],[66,58],[62,72],[58,82],[54,96],[50,118],[45,132],[40,142],[34,135],[28,122],[20,112],[12,108],[8,102],[10,94],[18,88],[22,78],[26,68],[30,58],[34,48],[38,40],[42,30],[46,20],[48,12],[53,5],[58,-4],[64,-10]],
  [[36,-9],[33,2],[30,10],[25,16],[20,25],[14,32],[8,42],[2,44],[-5,40],[-12,41],[-18,36],[-25,32],[-34,24],[-35,18],[-28,14],[-18,12],[-4,9],[5,2],[12,-4],[20,-10],[28,-12]],
  [[-11,112],[-17,115],[-22,120],[-25,128],[-32,133],[-35,140],[-31,149],[-24,153],[-17,146],[-12,135],[-10,124]],
  [[-1,130],[-5,140],[-7,151],[-4,154],[0,146],[1,137]],
  [[-10,48],[-17,44],[-25,43],[-26,48],[-17,51],[-11,50]],
];

function containsGeoPoint(latitude: number, longitude: number, polygon: GeoPoint[]) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const [yi, xi] = polygon[i];
    const [yj, xj] = polygon[j];
    const crosses = (yi > latitude) !== (yj > latitude) &&
      longitude < ((xj - xi) * (latitude - yi)) / ((yj - yi) || Number.EPSILON) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
}

const onSphere = (latitude: number, longitude: number) => {
  const lat = latitude * RADIANS;
  const lon = longitude * RADIANS;
  return [Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon)] as const;
};

const landDots: (readonly [number, number, number])[] = [];
const gridLines: (readonly [number, number, number])[][] = [];

function buildGeometry() {
  if (landDots.length) return;
  for (let latitude = -57; latitude <= 78; latitude += 2.5) {
    // Even spacing on the sphere rather than on the map.
    const step = 2.5 / Math.cos(latitude * RADIANS);
    for (let longitude = -180; longitude < 180; longitude += step) {
      if (landmasses.some((polygon) => containsGeoPoint(latitude, longitude, polygon))) landDots.push(onSphere(latitude, longitude));
    }
  }
  const samples = Array.from({ length: 73 }, (_, index) => index * 5);
  for (let latitude = -60; latitude <= 60; latitude += 20) gridLines.push(samples.map((longitude) => onSphere(latitude, longitude)));
  for (let longitude = 0; longitude < 180; longitude += 20) gridLines.push(samples.map((angle) => onSphere(angle - 90, longitude)));
}

export function mountGlobe(root: HTMLElement, signal: AbortSignal) {
  const canvas = root.querySelector<HTMLCanvasElement>('canvas')!;
  const dial = root.querySelector<HTMLElement>('[data-globe-dial]')!;
  const context = canvas.getContext('2d');
  if (!context) return;
  buildGeometry();

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const cards = [...root.querySelectorAll<HTMLElement>('[data-globe-card]')];
  const pins = [...root.querySelectorAll<HTMLAnchorElement>('[data-globe-pin]')].map((element) => {
    const latitude = Number(element.dataset.latitude);
    const longitude = Number(element.dataset.longitude);
    return { element, id: element.dataset.globePin!, latitude, longitude, position: onSphere(latitude, longitude), groups: (element.dataset.groups ?? '').split(' ') };
  });

  let size = 1;
  let radius = 1;
  let turned = 0;
  let startTurn: number | undefined;
  let offset = 0;
  let offsetGoal = 0;
  let tilt = 0.25;
  let tiltGoal = 0.25;
  let selected = '';
  let group = 'all';
  let frame = 0;
  let last = 0;
  let previous: { x: number; y: number; time: number } | undefined;

  const request = () => { if (!frame && !signal.aborted) { last = performance.now(); frame = requestAnimationFrame(draw); } };

  function draw(now: number) {
    frame = 0;
    if (!context) return;
    const dt = Math.min((now - last) / 1000 || 1 / 60, 0.05);
    last = now;
    const ease = reduced.matches ? 1 : 1 - Math.exp(-dt * 4);
    offset += (offsetGoal - offset) * ease;
    tilt += (tiltGoal - tilt) * ease;

    const spin = offset + turned;
    const [sinS, cosS, sinT, cosT] = [Math.sin(spin), Math.cos(spin), Math.sin(tilt), Math.cos(tilt)];
    const centre = size / 2;
    // Writes into shared variables: this runs a few thousand times per frame.
    let x = 0; let y = 0; let z = 0;
    const project = (point: readonly [number, number, number]) => {
      const depth = point[2] * cosS - point[0] * sinS;
      x = centre + (point[0] * cosS + point[2] * sinS) * radius;
      y = centre - (point[1] * cosT - depth * sinT) * radius;
      z = point[1] * sinT + depth * cosT;
    };

    context.clearRect(0, 0, size, size);
    context.fillStyle = '#242427';
    context.beginPath();
    context.arc(centre, centre, radius, 0, TAU);
    context.fill();

    context.strokeStyle = 'rgba(236,233,226,.13)';
    context.lineWidth = 1;
    context.beginPath();
    for (const line of gridLines) {
      let drawing = false;
      for (const point of line) {
        project(point);
        if (z > 0) { if (drawing) context.lineTo(x, y); else context.moveTo(x, y); drawing = true; } else drawing = false;
      }
    }
    context.stroke();

    context.fillStyle = 'rgba(236,233,226,.72)';
    context.beginPath();
    for (const dot of landDots) {
      project(dot);
      if (z <= 0.02) continue;
      const r = radius * 0.0078 * Math.sqrt(z);
      context.moveTo(x + r, y);
      context.arc(x, y, r, 0, TAU);
    }
    context.fill();

    for (const pin of pins) {
      project(pin.position);
      const shown = z > 0.08 && (group === 'all' || pin.groups.includes(group));
      pin.element.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0) scale(${(0.72 + 0.28 * Math.max(0, z)).toFixed(3)})`;
      pin.element.style.zIndex = String(Math.round(z * 100) + 100);
      pin.element.classList.toggle('is-behind', !shown);
    }
    if (Math.abs(offsetGoal - offset) > 0.0005 || Math.abs(tiltGoal - tilt) > 0.0005) request();
  }

  /** Shortest way round to put a pin in front of the viewer. */
  const face = (pin: (typeof pins)[number]) => {
    const wanted = -pin.longitude * RADIANS - turned;
    offsetGoal = offset + Math.atan2(Math.sin(wanted - offset), Math.cos(wanted - offset));
    tiltGoal = Math.max(-0.7, Math.min(0.7, pin.latitude * RADIANS * 0.65));
    request();
  };

  // Once the train stops, the globe clicks round to a pin so one is always in view.
  let settle = 0;
  let spun = false;
  const settleSoon = () => {
    window.clearTimeout(settle);
    settle = window.setTimeout(() => {
      if (previous) return settleSoon();
      let pin = pins.find((item) => item.id === selected);
      if (spun) {
        const angle = (item: (typeof pins)[number]) => Math.abs(Math.atan2(Math.sin(item.longitude * RADIANS + offset + turned), Math.cos(item.longitude * RADIANS + offset + turned)));
        pin = pins.filter((item) => group === 'all' || item.groups.includes(group)).sort((a, b) => angle(a) - angle(b))[0];
        spun = false;
      }
      if (pin) select(pin.id, true);
    }, 220);
  };

  const select = (id: string, bringToFront: boolean) => {
    const pin = pins.find((item) => item.id === id);
    if (!pin) return;
    selected = id;
    pins.forEach((item) => item.element.classList.toggle('is-active', item === pin));
    cards.forEach((card) => { card.hidden = card.dataset.globeCard !== id; });
    root.querySelectorAll('[data-globe-choose]').forEach((button) => button.setAttribute('aria-pressed', String((button as HTMLElement).dataset.globeChoose === id)));
    if (bringToFront) face(pin);
    request();
  };

  for (const pin of pins) {
    let before = '';
    pin.element.addEventListener('pointerenter', (event) => { if (event.pointerType === 'mouse') select(pin.id, false); }, { signal });
    pin.element.addEventListener('pointerdown', () => { before = selected; }, { signal });
    pin.element.addEventListener('focus', () => select(pin.id, pin.element.matches(':focus-visible')), { signal });
    // Touch has no hover: the first tap previews, the second opens.
    pin.element.addEventListener('click', (event) => {
      if ((event as PointerEvent).pointerType !== 'touch' || before === pin.id) return;
      event.preventDefault();
      event.stopPropagation();
      select(pin.id, true);
    }, { signal });
  }
  root.querySelectorAll<HTMLElement>('[data-globe-choose]').forEach((button) =>
    button.addEventListener('click', () => select(button.dataset.globeChoose!, true), { signal }));
  root.querySelectorAll<HTMLElement>('[data-globe-filter]').forEach((button) => button.addEventListener('click', () => {
    group = button.dataset.globeFilter!;
    root.querySelectorAll('[data-globe-filter]').forEach((item) => item.setAttribute('aria-pressed', String(item === button)));
    const matches = (item: { groups: string[] }) => group === 'all' || item.groups.includes(group);
    root.querySelectorAll<HTMLElement>('[data-globe-choose]').forEach((item) => { item.hidden = !matches({ groups: (item.dataset.groups ?? '').split(' ') }); });
    const current = pins.find((pin) => pin.id === selected);
    const next = current && matches(current) ? current : pins.find(matches);
    if (next) select(next.id, true);
    request();
  }, { signal }));

  dial.addEventListener('pointerdown', (event) => {
    if (event.button || (event.target as Element).closest('a')) return;
    previous = { x: event.clientX, y: event.clientY, time: event.timeStamp };
    dial.setPointerCapture(event.pointerId);
  }, { signal });
  dial.addEventListener('pointermove', (event) => {
    if (!previous) return;
    spun = true;
    push((event.clientX - previous.x) / radius / RADIANS_PER_TOOTH, (event.timeStamp - previous.time) / 1000);
    if (event.pointerType === 'mouse') tiltGoal = tilt = Math.max(-0.9, Math.min(0.9, tilt + (event.clientY - previous.y) / radius));
    previous = { x: event.clientX, y: event.clientY, time: event.timeStamp };
    request();
  }, { signal });
  const release = () => { if (previous) { previous = undefined; letGo(); settleSoon(); } };
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) dial.addEventListener(type, release, { signal });

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    size = canvas.clientWidth || 1;
    radius = size * 0.405;
    canvas.width = canvas.height = Math.round(size * dpr);
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (frame) cancelAnimationFrame(frame);
    draw(performance.now());
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  signal.addEventListener('abort', () => { observer.disconnect(); window.clearTimeout(settle); cancelAnimationFrame(frame); });

  follow(root, (turn) => { startTurn ??= turn; turned = (turn - startTurn) * RADIANS_PER_TOOTH; request(); settleSoon(); });
  if (pins[0]) { selected = pins[0].id; select(pins[0].id, true); offset = offsetGoal; tilt = tiltGoal; }
}
