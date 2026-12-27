import * as THREE from 'three';
import type { Vec3 } from '../../lib/tours';
import { targetSvg, type TargetName } from '../../lib/tours/targets';
import { createKit, ease, INK, ORANGE, PAPER, STEEL, type TourModel, type VisionState } from './kit';

/** Millimetres to scene units, so sizes below read like the CAD sketches they come from. */
const MM = 0.1;
const FRAME = 0x2c2c30;
const PCB = 0x2f7d4a;

/** Autonomous blimp. +z is forwards, y = 0 is the underside of the frame. */
export function buildBlimp(): TourModel {
  const { root, mesh, box, cylinder, part } = createKit(MM);
  // Everything that turns together in flight.
  const craft = new THREE.Group();
  root.add(craft);

  const polygon = (points: [number, number][]) => new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x * MM, y * MM)));
  /** Closed outline with every corner rounded. */
  const rounded = (points: [number, number][], radius: number) => {
    const path = new THREE.Path();
    points.forEach((point, index) => {
      const corner = new THREE.Vector2(...point);
      const towards = (other: [number, number]) => new THREE.Vector2(...other).sub(corner).setLength(radius).add(corner).multiplyScalar(MM);
      const start = towards(points.at(index - 1)!);
      const end = towards(points[(index + 1) % points.length]);
      if (index) path.lineTo(start.x, start.y);
      else path.moveTo(start.x, start.y);
      path.quadraticCurveTo(corner.x * MM, corner.y * MM, end.x, end.y);
    });
    path.closePath();
    return path;
  };
  /** A plate drawn in (z, y) that fills x from `x` to `x + depth`. */
  const sidePlate = (parent: THREE.Object3D, shape: THREE.Shape, x: number, depth: number) => {
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: depth * MM, bevelEnabled: false, curveSegments: 8 });
    geometry.rotateY(-Math.PI / 2).translate((x + depth) * MM, 0, 0);
    return mesh(parent, geometry, FRAME);
  };

  // ---- Frame: 42 x 77 x 25 mm body with 3 mm rails ----
  const frame = part('frame', craft);
  for (const x of [-21, 18]) {
    const wall = polygon([[-38.5, 0], [38.5, 0], [38.5, 25], [-38.5, 25]]);
    wall.holes.push(rounded([[-35.5, 3], [-35.5, 22], [35.5, 22], [35.5, 3]], 5));
    sidePlate(frame, wall, x, 3);
    // The nose, cut away inside so only its outline is left.
    const nose = polygon([[38.5, 2], [50.7, 2], [64, 25], [38.5, 25]]);
    nose.holes.push(rounded([[40.5, 4.5], [40.5, 22.5], [59, 22.5], [48.8, 4.5]], 3.5));
    sidePlate(frame, nose, x, 3);
    // Eyelets for the balloon hooks.
    for (const z of [-36.5, 36.5]) {
      const eyelet = polygon([[z - 1.97, 25], [z + 1.97, 25], [z + 1.97, 26.9]]);
      eyelet.absarc(z * MM, 26.9 * MM, 1.97 * MM, 0, Math.PI, false);
      eyelet.holes.push(new THREE.Path().absarc(z * MM, 26.9 * MM, 1.08 * MM, 0, Math.PI * 2, true));
      sidePlate(frame, eyelet, x < 0 ? -21 : 19, 2);
    }
  }
  for (const z of [-37, 37]) box(frame, [36, 3, 3], FRAME, [0, 1.5, z]);
  for (const z of [-29, 29]) {
    box(frame, [36, 2, 3], FRAME, [0, 1, z]);
    for (const x of [-11.5, 11.5]) cylinder(frame, 1, 5, FRAME, [x, 4.5, z]);
  }
  for (const x of [-19, 19]) for (const z of [-36.5, 36.5]) box(frame, [4, 17.5, 4], FRAME, [x, -8.75, z]);
  // The nose face leans out by 30 degrees, so the camera looks ahead and down.
  const TILT = Math.PI / 6;
  const onNose = (parent: THREE.Object3D) => {
    const face = new THREE.Group();
    face.position.set(0, 13.5 * MM, 57.35 * MM);
    face.rotation.x = TILT;
    parent.add(face);
    return face;
  };
  box(onNose(frame), [36, 26.5, 1.6], FRAME, [0, 0, -0.8]);

  const ARM_MOTOR = 46;
  const TIP_MOTOR = 71.5;
  for (const side of [-1, 1]) {
    const arm = new THREE.Shape()
      .moveTo(side * 19 * MM, 12.5 * MM)
      .lineTo(side * 74 * MM, 12.5 * MM)
      .lineTo(side * 74 * MM, 8 * MM)
      .quadraticCurveTo(side * 58 * MM, -10 * MM, side * 19 * MM, -12.5 * MM);
    arm.holes.push(new THREE.Path().absarc(side * ARM_MOTOR * MM, 0, 3.62 * MM, 0, Math.PI * 2, true));
    const plate = new THREE.ExtrudeGeometry(arm, { depth: 2 * MM, bevelEnabled: false, curveSegments: 24 });
    mesh(frame, plate.rotateX(-Math.PI / 2), FRAME);
    const ring = new THREE.Shape().absarc(0, 0, 6.14 * MM, 0, Math.PI * 2, false);
    ring.holes.push(new THREE.Path().absarc(0, 0, 3.64 * MM, 0, Math.PI * 2, true));
    mesh(frame, new THREE.ExtrudeGeometry(ring, { depth: 7.5 * MM, bevelEnabled: false, curveSegments: 24 }), FRAME, [side * TIP_MOTOR, 1, -12.5]);
  }

  // ---- Motors: four, each 25.4 mm long ----
  const motors = part('motors', craft);
  const blade = new THREE.Shape()
    .moveTo(0, -0.7 * MM)
    .bezierCurveTo(5 * MM, -3 * MM, 13 * MM, -3.2 * MM, 15.5 * MM, -0.6 * MM)
    .bezierCurveTo(16 * MM, 1.6 * MM, 8 * MM, 2.2 * MM, 0, 0.7 * MM);
  const bladeGeometry = new THREE.ExtrudeGeometry(blade, { depth: 0.5 * MM, bevelEnabled: false, curveSegments: 10 }).rotateX(0.32);
  const discGeometry = new THREE.CircleGeometry(15.5 * MM, 40);
  // Stands in for the blur of a fast propeller.
  const discMaterial = new THREE.MeshBasicMaterial({ color: INK, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false });
  discMaterial.userData.baseOpacity = 0;
  /** Built along +z, with the propeller at the front. */
  const addMotor = (position: Vec3, upright: boolean) => {
    const motor = new THREE.Group();
    motor.position.set(...position).multiplyScalar(MM);
    if (upright) motor.rotation.x = -Math.PI / 2;
    motors.add(motor);
    cylinder(motor, 3.6, 25.4, 0xb9bbbf, [0, 0, -12.7]).rotation.x = Math.PI / 2;
    cylinder(motor, 3.64, 1.6, PAPER, [0, 0, -25.6]).rotation.x = Math.PI / 2;
    cylinder(motor, 0.5, 4, STEEL, [0, 0, 2]).rotation.x = Math.PI / 2;
    const propeller = new THREE.Group();
    propeller.position.z = 4 * MM;
    motor.add(propeller);
    cylinder(propeller, 1.6, 3, ORANGE, [0, 0, 0]).rotation.x = Math.PI / 2;
    for (const turn of [0, Math.PI]) mesh(propeller, bladeGeometry, ORANGE).rotation.z = turn;
    const disc = new THREE.Mesh(discGeometry, discMaterial);
    disc.position.z = 4 * MM;
    motor.add(disc);
    return propeller;
  };
  const tips = [-1, 1].map((side) => addMotor([side * TIP_MOTOR, 1, 9.7], false));
  const lifts = [-1, 1].map((side) => addMotor([side * ARM_MOTOR, 5.2, 0], true));
  tips[0].rotation.z = 0.9;
  tips[1].rotation.z = -0.9;
  lifts[0].rotation.z = 0.5;
  lifts[1].rotation.z = -0.5;

  // ---- Electronics on the four posts ----
  const board = part('board', craft);
  box(board, [30, 1.4, 65], PCB, [0, 2.9, 0]);
  box(board, [12, 1.3, 12], INK, [-1, 4.2, -6]);
  box(board, [7, 1, 7], INK, [2, 4.1, 10]);
  for (const z of [-12, -20]) box(board, [5, 2.6, 7], STEEL, [13.5, 4.9, z]);
  box(board, [5, 3, 11], STEEL, [13.5, 5.1, 20]);
  for (let pin = 0; pin < 10; pin += 1) box(board, [1.8, 0.8, 1.8], 0xc9a24b, [-13, 4, -20 + pin * 4.4]);
  for (const [x, z] of [[-7, 20], [-3, 20], [7, 0], [7, -4], [-8, -18]]) box(board, [1.6, 0.9, 2.6], 0xb98d5c, [x, 4.05, z]);

  // ---- PiCam ----
  const camera = part('camera', craft);
  const eye = onNose(camera);
  box(eye, [25, 23.5, 1], PCB, [0, 0, 0.6]);
  for (const x of [-10.5, 10.5]) for (const y of [-7.5, 4.8]) cylinder(eye, 0.87, 3, FRAME, [x, y, 1.8]).rotation.x = Math.PI / 2;
  box(eye, [8.5, 5, 1.4], 0xd8b13c, [0, 7.4, 1.8]);
  box(eye, [8.6, 8.6, 4], INK, [0, -2.4, 3.1]);
  cylinder(eye, 3.6, 2.6, INK, [0, -2.4, 6]).rotation.x = Math.PI / 2;
  cylinder(eye, 2.7, 0.4, ORANGE, [0, -2.4, 7.3]).rotation.x = Math.PI / 2;
  cylinder(eye, 2, 0.5, 0x3a3f4d, [0, -2.4, 7.5]).rotation.x = Math.PI / 2;

  // ---- Balloon and hooks ----
  const envelope = part('envelope', craft);
  const RADII = new THREE.Vector3(12, 7, 12);
  const CENTRE = 13.6;
  const GORES = 20;
  /** Point on the balloon. Panels bulge between their seams. */
  const onBalloon = (around: number, height: number, out = 1) => {
    const bulge = 1 - 0.028 * (1 - Math.abs(Math.sin((around * GORES) / 2))) * Math.cos(height);
    return new THREE.Vector3(Math.sin(around) * Math.cos(height) * bulge, Math.sin(height), Math.cos(around) * Math.cos(height) * bulge).multiplyScalar(out).multiply(RADII);
  };
  const skin = new THREE.SphereGeometry(1, GORES * 8, 40);
  const spot = skin.getAttribute('position');
  const uv = skin.getAttribute('uv');
  for (let index = 0; index < spot.count; index += 1) {
    const point = onBalloon(uv.getX(index) * Math.PI * 2, (uv.getY(index) - 0.5) * Math.PI);
    spot.setXYZ(index, point.x, point.y, point.z);
  }
  skin.computeVertexNormals();
  const balloon = new THREE.Group();
  balloon.position.y = CENTRE;
  envelope.add(balloon);
  balloon.add(new THREE.Mesh(skin, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.34, metalness: 0.12 })));
  const seams: THREE.Vector3[] = [];
  for (let gore = 0; gore < GORES; gore += 1) {
    const around = (gore / GORES) * Math.PI * 2;
    for (let step = 0; step < 32; step += 1) {
      for (const end of [step, step + 1]) seams.push(onBalloon(around, (end / 32 - 0.5) * Math.PI, 1.002));
    }
  }
  balloon.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(seams), new THREE.LineBasicMaterial({ color: INK, transparent: true, opacity: 0.22 })));

  const hooks = part('hooks', craft);
  const wire = (from: THREE.Vector3, to: THREE.Vector3) => {
    const geometry = new THREE.CylinderGeometry(0.05, 0.05, from.distanceTo(to), 8);
    const item = mesh(hooks, geometry, INK, [0, 0, 0], false);
    item.position.lerpVectors(from, to, 0.5);
    item.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize());
  };
  for (const x of [-20, 20]) {
    for (const z of [-36.5, 36.5]) {
      // An open ring through the eyelet, then a line up to the balloon.
      const ring = mesh(hooks, new THREE.TorusGeometry(0.26, 0.05, 10, 32, Math.PI * 1.75), ORANGE, [x, 29, z], false);
      ring.rotation.z = Math.PI * 0.62;
      const patch = onBalloon(Math.atan2(x * 1.9, z * 1.35), -0.98);
      patch.y += CENTRE;
      wire(new THREE.Vector3(x * MM, 3.16, z * MM), patch);
      const outwards = patch.clone().setY(patch.y - CENTRE).divide(RADII).divide(RADII).normalize();
      const pad = mesh(hooks, new THREE.CylinderGeometry(0.42, 0.42, 0.08, 24), ORANGE, [0, 0, 0], false);
      pad.position.copy(patch);
      pad.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), outwards);
    }
  }

  // ---- Demos ----
  const blur = { motors: 0, vision: 0 };
  /** Spins the propellers by the time passed since this demo's last frame. */
  const spinner = (name: keyof typeof blur) => {
    let last = 0;
    return (seconds: number, strength: number, left: number, right: number, lift: number) => {
      const step = THREE.MathUtils.clamp(seconds - last, 0, 0.05) * strength;
      last = seconds;
      tips[0].rotation.z += left * step;
      tips[1].rotation.z -= right * step;
      lifts[0].rotation.z += lift * step;
      lifts[1].rotation.z -= lift * step;
      blur[name] = strength * 0.13;
      discMaterial.userData.baseOpacity = Math.max(blur.motors, blur.vision);
    };
  };
  const spinForMotors = spinner('motors');
  const spinForVision = spinner('vision');

  const motorsDemo = (seconds: number, strength: number) => {
    // Speeds sway between the tips, the way they do to steer.
    const steer = Math.sin(seconds * 1.1);
    spinForMotors(seconds, strength, 15 + steer * 8, 15 - steer * 8, 13);
  };

  // Where the camera points: straight out of the tilted nose.
  const DISTANCE = 11;
  const VIEW = 13;
  const lensAt = new THREE.Vector3(0, -2.4 * MM, 7.4 * MM).applyAxisAngle(new THREE.Vector3(1, 0, 0), TILT).add(eye.position);
  const axis = new THREE.Vector3(0, -Math.sin(TILT), Math.cos(TILT));
  const beam = new THREE.Group();
  beam.position.copy(lensAt);
  beam.rotation.x = TILT;
  craft.add(beam);
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => new THREE.Vector3((x * VIEW) / 2, (y * VIEW * 3) / 8, DISTANCE));
  const tip = new THREE.Vector3();
  const beamLines = new THREE.LineBasicMaterial({ color: ORANGE, transparent: true, opacity: 0 });
  const beamFill = new THREE.MeshBasicMaterial({ color: ORANGE, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false });
  beam.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(corners.flatMap((corner, index) => [tip, corner, corner, corners[(index + 1) % 4]])), beamLines));
  beam.add(new THREE.Mesh(new THREE.BufferGeometry().setFromPoints(corners.flatMap((corner, index) => [tip, corner, corners[(index + 1) % 4]])), beamFill));

  const script = ([['tag', -0.3], ['face', 0.04], ['hand', 0.38], ['face', 0.04]] as [TargetName, number][]).map(([name, bearing]) => {
    const pivot = new THREE.Group();
    pivot.rotation.y = bearing;
    root.add(pivot);
    const texture = new THREE.TextureLoader().load(`data:image/svg+xml,${encodeURIComponent(targetSvg(name, 512))}`);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
    const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, opacity: 0, side: THREE.DoubleSide });
    const card = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 3.6), material);
    card.position.copy(lensAt).addScaledVector(axis, DISTANCE);
    // Face the lens.
    card.rotation.x = TILT - Math.PI;
    card.rotation.z = Math.PI;
    pivot.add(card);
    return { name, bearing, card, material };
  });
  const TURN = 4.6;
  const vision: VisionState = { target: 'tag', x: 0, shown: 0, found: 0, centred: false };
  const visionDemo = (seconds: number, strength: number) => {
    const index = Math.floor(seconds / TURN) % script.length;
    const time = seconds % TURN;
    const target = script[index];
    const { name, bearing } = target;
    // The first turn starts from straight ahead, later ones from the last target.
    const previous = seconds < TURN ? 0 : script[(index + script.length - 1) % script.length].bearing;
    const turned = ease((time - 1.2) / 1.9);
    const heading = THREE.MathUtils.lerp(previous, bearing, turned);
    // Rate of turn: a hump over the middle of the move, signed by direction.
    const rate = Math.sin(turned * Math.PI) * Math.sign(bearing - previous);
    craft.rotation.set(Math.sin(seconds * 0.9) * 0.018 * strength, heading * strength, -rate * 0.035 * strength);
    craft.position.y = Math.sin(seconds * 1.25) * 0.22 * strength;
    spinForVision(seconds, strength, 14 + rate * 10, 14 - rate * 10, 11);

    vision.target = name;
    vision.shown = ease(time / 0.5) * (1 - ease((time - TURN + 0.5) / 0.5));
    vision.found = ease((time - 0.6) / 0.3) * vision.shown;
    vision.x = (-Math.tan(bearing - heading) * DISTANCE) / VIEW;
    vision.centred = turned > 0.985;
    for (const item of script) {
      item.material.opacity = item === target ? vision.shown * strength : 0;
      item.card.visible = item.material.opacity > 0.003;
    }
    beamLines.opacity = (0.35 + vision.found * 0.5) * strength;
    beamFill.opacity = (0.04 + vision.found * 0.07) * strength;
    beam.visible = strength > 0.003;
    return vision;
  };
  motorsDemo(0, 0);
  visionDemo(0, 0);

  return { root, demos: { motors: motorsDemo, vision: visionDemo } };
}
