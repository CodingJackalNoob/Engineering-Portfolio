import * as THREE from 'three';
import type { Tour, Vec3 } from '../../lib/tours';
import { buildWizardChess, type TourModel } from './wizard-chess';

const builders: Record<string, () => TourModel> = { 'wizard-chess': buildWizardChess };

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
    const materials: THREE.Material[] = [];
    object.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      // Clone so fading one part never fades another that shares a material.
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map((item) => item.clone()) : mesh.material.clone();
      for (const material of [mesh.material].flat()) { material.transparent = true; materials.push(material); }
      for (const line of mesh.children) {
        const outline = line as THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
        if (!outline.isLineSegments) continue;
        outline.material = outline.material.clone();
        outline.material.userData.baseOpacity = outline.material.opacity;
        materials.push(outline.material);
      }
    });
    return [{ id, object, materials, home: object.position.clone(), bounds: new THREE.Box3().setFromObject(object), opacity: 1 }];
  });

  const whole = new THREE.Box3().setFromObject(model.root);
  const offsetOf = (step: number, id: string): Vec3 => tour.steps[step].explode?.[id] ?? [0, 0, 0];

  // Precompute the camera target and framing radius of every step.
  const shots = tour.steps.map((step, index) => {
    const framed = new THREE.Box3();
    for (const part of parts) {
      if (step.focus.length && !step.focus.includes(part.id)) continue;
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
    else camera.setViewOffset(width, height, 0, height * 0.18, width, height);
  };
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(canvas);
  resize();

  let progress = -1;
  let active = -1;
  let frame = 0;
  let last = 0;
  let clock = 0;
  let strength = 0;
  const target = new THREE.Vector3();
  const direction = new THREE.Vector3();
  const next = new THREE.Vector3();

  const scrollProgress = () => {
    const box = section.getBoundingClientRect();
    const travel = box.height - window.innerHeight;
    return travel > 0 ? THREE.MathUtils.clamp(-box.top / travel, 0, 1) : 0;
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

    const focus = tour.steps[current].focus;
    for (const part of parts) {
      const a = offsetOf(from, part.id);
      const b = offsetOf(to, part.id);
      part.object.position.set(
        part.home.x + THREE.MathUtils.lerp(a[0], b[0], blend),
        part.home.y + THREE.MathUtils.lerp(a[1], b[1], blend),
        part.home.z + THREE.MathUtils.lerp(a[2], b[2], blend),
      );
      const wanted = !focus.length || focus.includes(part.id) ? 1 : 0.13;
      part.opacity = reduced.matches ? wanted : THREE.MathUtils.damp(part.opacity, wanted, 7, dt);
      for (const material of part.materials) {
        material.opacity = part.opacity * (material.userData.baseOpacity ?? 1);
        material.depthWrite = part.opacity > 0.5;
      }
    }

    const running = tour.steps[current].animate && !reduced.matches ? 1 : 0;
    strength = THREE.MathUtils.damp(strength, running, 5, dt);
    clock = strength > 0.01 ? clock + dt : 0;
    model.animate?.(clock, strength);

    target.lerpVectors(shots[from].target, shots[to].target, blend);
    direction.lerpVectors(shots[from].direction, shots[to].direction, blend).normalize();
    const narrow = width > 860 ? 1.12 : Math.max(1, 1.05 / camera.aspect);
    const distance = THREE.MathUtils.lerp(shots[from].distance, shots[to].distance, blend) * narrow;
    camera.position.copy(target).add(next.copy(direction).multiplyScalar(distance));
    camera.lookAt(target);
    renderer.render(scene, camera);
  };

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
