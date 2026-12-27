import * as THREE from 'three';
import type { Demo, Tour, Vec3 } from '../../lib/tours';
import { tourTravel } from '../../lib/tours/scroll';
import { targets } from '../../lib/tours/targets';
import { buildBlimp } from './blimp';
import { buildQuadruped } from './quadruped';
import type { GaitState, TourModel, VisionState, VoiceState } from './kit';
import { buildWizardChess } from './wizard-chess';

const builders: Record<string, () => TourModel> = { 'wizard-chess': buildWizardChess, blimp: buildBlimp, quadruped: buildQuadruped };

async function loadModel(source: string): Promise<TourModel> {
  if (source.startsWith('procedural:')) {
    const build = builders[source.slice('procedural:'.length)];
    if (!build) throw new Error(`Unknown procedural model: ${source}`);
    return build();
  }
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const gltf = await new GLTFLoader().loadAsync(source);
  // Normalise any export to roughly the same size as the built-in models.
  const bounds = new THREE.Box3().setFromObject(gltf.scene);
  const size = bounds.getSize(new THREE.Vector3());
  const scale = 10 / (Math.max(size.x, size.y, size.z) || 1);
  gltf.scene.scale.multiplyScalar(scale);
  gltf.scene.position.copy(bounds.getCenter(new THREE.Vector3()).multiplyScalar(-scale));
  return { root: new THREE.Group().add(gltf.scene) };
}

/** Drives the microphone, transcript and square readout beside the model. */
function bindVoicePanel(panel: HTMLElement) {
  const bars = [...panel.querySelectorAll<HTMLElement>('[data-voice-bars] i')];
  const phrase = panel.querySelector<HTMLElement>('[data-voice-phrase]')!;
  const squares = panel.querySelectorAll<HTMLElement>('[data-voice-square]');
  const track = panel.querySelector<HTMLElement>('[data-voice-track]')!;
  let shown = '';
  return (voice: VoiceState, time: number) => {
    if (shown !== voice.phrase) {
      shown = voice.phrase;
      phrase.replaceChildren(...voice.phrase.split(' ').map((word) => Object.assign(document.createElement('span'), { textContent: word })));
      squares[0].textContent = voice.from;
      squares[1].textContent = voice.to;
    }
    bars.forEach((bar, index) => {
      const shape = Math.sin((index / (bars.length - 1)) * Math.PI);
      const wave = Math.abs(Math.sin(time * 11 + index * 0.9) * Math.sin(time * 6.3 - index * 0.47));
      bar.style.transform = `scaleY(${(0.07 + voice.level * shape * (0.25 + wave * 0.75)).toFixed(3)})`;
    });
    const words = phrase.children;
    for (let index = 0; index < words.length; index += 1) words[index].classList.toggle('is-heard', voice.heard > (index + 0.6) / words.length);
    panel.classList.toggle('is-parsed', voice.heard >= 1);
    track.style.transform = `scaleX(${voice.moved.toFixed(3)})`;
  };
}

/** Drives the camera picture beside the model. */
function bindVisionPanel(panel: HTMLElement) {
  const frame = panel.querySelector<HTMLElement>('[data-vision-target]')!;
  const art = panel.querySelectorAll<HTMLElement>('[data-vision-art]');
  const label = panel.querySelector<HTMLElement>('[data-vision-label]')!;
  const status = panel.querySelector<HTMLElement>('[data-vision-status]')!;
  let shown = '';
  return (vision: VisionState) => {
    if (shown !== vision.target) {
      shown = vision.target;
      art.forEach((item) => { item.hidden = item.dataset.visionArt !== shown; });
      label.textContent = targets[vision.target].label;
    }
    frame.style.transform = `translateX(${(vision.x * 100).toFixed(2)}cqw)`;
    frame.style.opacity = vision.shown.toFixed(3);
    panel.classList.toggle('is-found', vision.found > 0.5);
    panel.classList.toggle('is-centred', vision.centred);
    const words = vision.found <= 0.5 ? 'Looking' : vision.centred ? 'Centred' : 'Turning to follow';
    if (status.textContent !== words) status.textContent = words;
  };
}

/** Scrolls the footfall chart beside the model. The line marks now. */
function bindGaitPanel(panel: HTMLElement) {
  const rows = [...panel.querySelectorAll<HTMLElement>('[data-gait-leg]')];
  return (gait: GaitState) => {
    rows.forEach((row, index) => {
      row.style.setProperty('--phase', gait.phases[index].toFixed(3));
      row.classList.toggle('is-down', gait.phases[index] < gait.duty);
    });
  };
}

/** Binds one scroll tour. Resolves to a cleanup function. */
export async function mountTour(section: HTMLElement, signal: AbortSignal) {
  const tour = JSON.parse(section.dataset.tour ?? '') as Tour;
  const canvas = section.querySelector<HTMLCanvasElement>('canvas')!;
  const cards = [...section.querySelectorAll<HTMLElement>('[data-tour-step]')];
  const dots = [...section.querySelectorAll<HTMLButtonElement>('[data-tour-dot]')];
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const model = await loadModel(tour.model);
  if (signal.aborted) { renderer.dispose(); return; }

  const scene = new THREE.Scene();
  scene.add(model.root, new THREE.HemisphereLight(0xffffff, 0x8d877c, 2.1));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(6, 12, 8);
  scene.add(sun);
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 300);

  const parts = tour.parts.flatMap((id) => {
    const object = model.root.getObjectByName(id);
    if (!object) { console.warn(`Tour part "${id}" is not in the model.`); return []; }
    // One clone per part, so fading one part never fades another that shares a material.
    // A model may read or drive a material later, so ones it owns outright are kept.
    const clones = new Map<THREE.Material, THREE.Material>();
    const own = (source: THREE.Material) => {
      let material = clones.get(source);
      if (!material) {
        material = source.userData.baseOpacity === undefined ? source.clone() : source;
        material.userData.baseOpacity ??= source.opacity;
        material.transparent = true;
        clones.set(source, material);
      }
      return material;
    };
    object.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.material) return;
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(own) : own(mesh.material);
    });
    const materials = [...clones.values()];
    return [{ id, object, materials, home: object.position.clone(), bounds: new THREE.Box3().setFromObject(object), opacity: 1 }];
  });

  const whole = new THREE.Box3().setFromObject(model.root);
  const offsetOf = (step: number, id: string): Vec3 => tour.steps[step].explode?.[id] ?? [0, 0, 0];

  // Precompute the camera target and framing radius of every step.
  const shots = tour.steps.map((step, index) => {
    const framed = new THREE.Box3();
    for (const part of parts) {
      const framing = step.frame ?? step.focus;
      if (framing.length && !framing.includes(part.id)) continue;
      framed.union(part.bounds.clone().translate(new THREE.Vector3(...offsetOf(index, part.id))));
    }
    if (framed.isEmpty()) framed.copy(whole);
    const sphere = framed.getBoundingSphere(new THREE.Sphere());
    return {
      target: sphere.center,
      distance: (sphere.radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2))) * (step.zoom ?? 1) * 0.9,
      direction: new THREE.Vector3(...step.view).normalize(),
    };
  });

  let width = 0;
  let height = 0;
  const resize = () => {
    width = canvas.clientWidth || 1;
    height = canvas.clientHeight || 1;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    // Keep the model clear of the text card: beside it when wide, above it when narrow.
    if (width > 860) camera.setViewOffset(width, height, -width * 0.17, 0, width, height);
    else camera.setViewOffset(width, height, 0, height * 0.155, width, height);
  };
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(canvas);
  resize();

  let progress = -1;
  let active = -1;
  let frame = 0;
  let last = 0;
  const target = new THREE.Vector3();
  const direction = new THREE.Vector3();
  const next = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const pointer = new THREE.Vector2();
  const look = new THREE.Vector2();
  section.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'mouse') return;
    pointer.set((event.clientX / window.innerWidth) * 2 - 1, (event.clientY / window.innerHeight) * 2 - 1);
  }, { signal, passive: true });
  const panelFor = (demo: Demo) => section.querySelector<HTMLElement>(`[data-demo="${demo}"]`);
  const voicePanel = panelFor('voice');
  const visionPanel = panelFor('vision');
  const gaitPanel = panelFor('trot');
  const showVoice = voicePanel && bindVoicePanel(voicePanel);
  const showVision = visionPanel && bindVisionPanel(visionPanel);
  const showGait = gaitPanel && bindGaitPanel(gaitPanel);
  // Each demo keeps its own clock, so one can fade out while another starts.
  const demos = (['voice', 'vision', 'motors', 'linkage', 'trot'] as const)
    .filter((name) => model.demos?.[name])
    .map((name) => ({ name, clock: 0, strength: 0 }));

  const scrollProgress = () => {
    return THREE.MathUtils.clamp(-section.getBoundingClientRect().top / tourTravel(section), 0, 1);
  };

  const render = (now: number) => {
    frame = requestAnimationFrame(render);
    const dt = last ? Math.min((now - last) / 1000, 0.05) : 1 / 60;
    last = now;
    const goal = scrollProgress() * (tour.steps.length - 1);
    // Damping turns wheel notches into continuous motion.
    progress = progress < 0 || reduced.matches ? goal : THREE.MathUtils.damp(progress, goal, 5.5, dt);
    const position = reduced.matches ? Math.round(progress) : progress;
    const from = Math.min(Math.floor(position), tour.steps.length - 1);
    const to = Math.min(from + 1, tour.steps.length - 1);
    // Hold each step for a moment at both ends of the transition.
    const blend = THREE.MathUtils.smootherstep(position - from, 0.12, 0.88);
    const current = Math.round(position);

    if (current !== active) {
      active = current;
      cards.forEach((card, index) => card.classList.toggle('is-active', index === current));
      dots.forEach((dot, index) => dot.setAttribute('aria-current', String(index === current)));
    }

    const { focus, hide } = tour.steps[current];
    for (const part of parts) {
      const a = offsetOf(from, part.id);
      const b = offsetOf(to, part.id);
      part.object.position.set(
        part.home.x + THREE.MathUtils.lerp(a[0], b[0], blend),
        part.home.y + THREE.MathUtils.lerp(a[1], b[1], blend),
        part.home.z + THREE.MathUtils.lerp(a[2], b[2], blend),
      );
      const wanted = hide?.includes(part.id) ? 0 : !focus.length || focus.includes(part.id) ? 1 : 0.13;
      part.opacity = reduced.matches ? wanted : THREE.MathUtils.damp(part.opacity, wanted, 7, dt);
      if (Math.abs(part.opacity - wanted) < 0.004) part.opacity = wanted;
      part.object.visible = part.opacity > 0;
      for (const material of part.materials) {
        const opacity = part.opacity * material.userData.baseOpacity;
        material.opacity = opacity;
        // Solid parts render in the opaque pass; sorting them as glass made faces flicker.
        const transparent = opacity < 1;
        // Solid materials get a shader that ignores opacity, so switching needs the other one.
        if (material.transparent !== transparent) material.needsUpdate = true;
        material.transparent = transparent;
        material.depthWrite = opacity > 0.5;
      }
    }

    for (const demo of demos) {
      const running = tour.steps[current].animate === demo.name && !reduced.matches;
      demo.strength = THREE.MathUtils.damp(demo.strength, running ? 1 : 0, 5, dt);
      demo.clock = demo.strength > 0.01 ? demo.clock + dt : 0;
      if (demo.name === 'voice') {
        const voice = model.demos!.voice!(demo.clock, demo.strength);
        if (running) showVoice?.(voice, demo.clock);
      } else if (demo.name === 'vision') {
        const vision = model.demos!.vision!(demo.clock, demo.strength);
        if (running) showVision?.(vision);
      } else if (demo.name === 'trot') {
        const gait = model.demos!.trot!(demo.clock, demo.strength);
        if (running) showGait?.(gait);
      } else model.demos![demo.name]!(demo.clock, demo.strength);
    }

    target.lerpVectors(shots[from].target, shots[to].target, blend);
    direction.lerpVectors(shots[from].direction, shots[to].direction, blend).normalize();
    const narrow = width > 860 ? 1.12 : Math.max(1, 1.05 / camera.aspect);
    const distance = shots[from].distance * (shots[to].distance / shots[from].distance) ** blend * narrow;
    // A little parallax keeps held shots alive.
    look.x = THREE.MathUtils.damp(look.x, reduced.matches ? 0 : pointer.x, 3, dt);
    look.y = THREE.MathUtils.damp(look.y, reduced.matches ? 0 : pointer.y, 3, dt);
    direction.applyAxisAngle(up, look.x * -0.16);
    direction.y += look.y * 0.09;
    direction.normalize();
    camera.position.copy(target).add(next.copy(direction).multiplyScalar(distance));
    camera.lookAt(target);
    renderer.render(scene, camera);
  };

  // Compile up front so the first scroll doesn't stutter.
  for (const transparent of [true, false]) {
    for (const material of parts.flatMap((part) => part.materials)) {
      material.transparent = transparent;
      material.needsUpdate = true;
    }
    renderer.compile(scene, camera);
  }
  const visibility = new IntersectionObserver(([entry]) => {
    cancelAnimationFrame(frame);
    frame = 0;
    last = 0;
    if (entry.isIntersecting) frame = requestAnimationFrame(render);
  });
  visibility.observe(section);
  section.classList.add('is-live');

  return () => {
    cancelAnimationFrame(frame);
    visibility.disconnect();
    resizeObserver.disconnect();
    scene.traverse((child) => {
      const mesh = child as THREE.Mesh;
      mesh.geometry?.dispose();
      for (const material of [mesh.material ?? []].flat()) material.dispose();
    });
    renderer.dispose();
    renderer.forceContextLoss();
  };
}
