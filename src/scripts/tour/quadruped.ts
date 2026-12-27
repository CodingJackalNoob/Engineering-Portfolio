import * as THREE from 'three';
import type { Vec3 } from '../../lib/tours';
import { createKit, INK, ORANGE, STEEL, type GaitState, type TourModel } from './kit';

/** Millimetres to scene units, so sizes below read like the CAD sketches they come from. */
const MM = 1 / 30;
const BODY = 0x2c2c30;
const SHIN = 0xd8d5cc;
const DISC = 0xb4bac3;
const BRASS = 0xd9a05f;

/** A point or direction in a leg's own plane: [forwards, up]. */
type Flat = [number, number];
const polar = (angle: number, length: number): Flat => [Math.cos(angle) * length, Math.sin(angle) * length];
const add = (a: Flat, b: Flat): Flat => [a[0] + b[0], a[1] + b[1]];
const angleOf = (from: Flat, to: Flat) => Math.atan2(to[1] - from[1], to[0] - from[0]);
/** Where two circles meet, on the left or right of the line between their centres. */
const meet = (a: Flat, ra: number, b: Flat, rb: number, side: 1 | -1): Flat => {
  const gap = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const bend = Math.acos(THREE.MathUtils.clamp((ra * ra + gap * gap - rb * rb) / (2 * ra * gap), -1, 1));
  return add(a, polar(angleOf(a, b) + side * bend, ra));
};

// Leg geometry, measured from the hip.
const FEMUR = 148;
const TIBIA = 100;
const FOOT = 20;
const LEVER = 36;
const DISC_PIN = 38;
const DISC_PIN_ANGLE = -1.92;
const HORN_AT: Flat = [37, -20];
const HORN = 39;
const SHORT_ROD = 41;
const HIP: Flat = [0, 0];
const STAND: Flat = [-42, -148];
const HIP_HEIGHT = 30;
const GROUND = HIP_HEIGHT + STAND[1] - FOOT;
// How far out each layer of the leg sits, so nothing shares space with its neighbour.
const LAYER = { horn: 90, disc: 94.5, rod: 102, femur: 106.5, outer: 118 };

/** Quadruped with two motors per leg. +z is forwards, +x is its left, y = 0 is the top of the base plate. */
export function buildQuadruped(): TourModel {
  const { root, mesh, box, cylinder, part } = createKit(MM);

  const outline = (points: Flat[]) => new THREE.Shape(points.map(([u, v]) => new THREE.Vector2(u * MM, v * MM)));
  /** Two circles joined by their outer tangents: the shape of most leg parts. */
  const link = (length: number, near: number, far: number) => {
    const lean = Math.acos((near - far) / length);
    const shape = new THREE.Shape();
    shape.absarc(0, 0, near * MM, lean, Math.PI * 2 - lean, false);
    shape.absarc(length * MM, 0, far * MM, -lean, lean, false);
    return shape.closePath() as unknown as THREE.Shape;
  };
  /** A plate drawn in the leg's plane, from `x` outwards by `depth`, on the given side of the body. */
  const plate = (parent: THREE.Object3D, shape: THREE.Shape, side: number, x: number, depth: number, color: number) => {
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: depth * MM, bevelEnabled: false, curveSegments: 20 });
    geometry.rotateY(-Math.PI / 2).translate((side > 0 ? x + depth : -x) * MM, 0, 0);
    return mesh(parent, geometry, color);
  };
  /** A round pin across the leg. */
  const pin = (parent: THREE.Object3D, side: number, [z, y]: Flat, radius: number, from: number, to: number, color: number) => {
    const item = cylinder(parent, radius, to - from, color, [(side * (from + to)) / 2, y, z]);
    item.rotation.z = Math.PI / 2;
    return item;
  };

  // ---- Body: base plate, end plates and four motor bays ----
  const body = part('body');
  const HALF = 158.75;
  const base = new THREE.Shape(([
    [-47.6, -HALF], [47.6, -HALF], [47.6, -57.15], [69.85, -57.15], [69.85, 57.15], [47.6, 57.15],
    [47.6, HALF], [-47.6, HALF], [-47.6, 57.15], [-69.85, 57.15], [-69.85, -57.15], [-47.6, -57.15],
  ] as Flat[]).map(([x, z]) => new THREE.Vector2(x * MM, z * MM)));
  mesh(body, new THREE.ExtrudeGeometry(base, { depth: 3 * MM, bevelEnabled: false }).rotateX(Math.PI / 2), BODY);
  for (const end of [-1, 1]) {
    const face = new THREE.Shape(([[-81.43, -3], [81.43, -3], [81.43, 58.7], [-81.43, 58.7]] as Flat[]).map(([x, y]) => new THREE.Vector2(x * MM, y * MM)));
    const holes: Flat[] = [[-25.4, 52.4], [-25.4, 39.7], [0, 52.4], [0, 39.7], [25.4, 52.4], [25.4, 39.7]];
    for (const x of [-69.6, 69.6]) holes.push([x, 13], [x, 27], [x - 7, 20], [x + 7, 20]);
    for (const [x, y] of holes) face.holes.push(new THREE.Path().absarc(x * MM, y * MM, 1.65 * MM, 0, Math.PI * 2, true));
    mesh(body, new THREE.ExtrudeGeometry(face, { depth: 3 * MM, bevelEnabled: false, curveSegments: 8 }), BODY, [0, 0, end > 0 ? HALF : -HALF - 3]);
  }

  // Hollow side pods along the middle, open towards the battery.
  const pods = part('pods');
  for (const side of [-1, 1]) {
    box(pods, [3.2, 63.5, 114.3], BODY, [side * 87.3, 31.75, 0]);
    box(pods, [41.2, 3.2, 114.3], BODY, [side * 65.1, 61.9, 0]);
    box(pods, [41.2, 3.2, 114.3], BODY, [side * 65.1, 1.6, 0]);
    for (const z of [-55.55, 55.55]) box(pods, [41.2, 57.1, 3.2], BODY, [side * 65.1, 31.75, z]);
  }

  // ---- Top plate: 127 x 63.5 mm with a grid of mounting holes ----
  const deck = part('deck');
  const top = new THREE.Shape();
  const corner = 6.35;
  for (const [x, z, turn] of [[57.15, 25.4, 0], [-57.15, 25.4, 1], [-57.15, -25.4, 2], [57.15, -25.4, 3]]) {
    top.absarc(x * MM, z * MM, corner * MM, (turn * Math.PI) / 2, ((turn + 1) * Math.PI) / 2, false);
  }
  const grid: Flat[] = [-38.1, -19.05, 0, 19.05, 38.1].flatMap((x) => [-25.4, 0, 25.4].map((z): Flat => [x, z]));
  for (const x of [-57.15, 57.15]) for (const z of [-25.4, -12.7, 0, 12.7, 25.4]) grid.push([x, z]);
  for (const [x, z] of grid) top.holes.push(new THREE.Path().absarc(x * MM, z * MM, 1.65 * MM, 0, Math.PI * 2, true));
  mesh(deck, new THREE.ExtrudeGeometry(top, { depth: 3.175 * MM, bevelEnabled: false, curveSegments: 8 }).rotateX(-Math.PI / 2), BRASS, [0, 63.6, 0]);

  // ---- Electronics ----
  const electronics = part('electronics');
  box(electronics, [35.4, 24.9, 103.1], 0x3d4a63, [0, 12.6, 0]);
  box(electronics, [35.6, 25.1, 16], ORANGE, [0, 12.6, 22]);
  for (const x of [-24.5, 24.5]) for (const z of [-147.4, -89.4]) cylinder(electronics, 2.6, 5, STEEL, [x, 2.6, z]);
  box(electronics, [56, 1.5, 85], 0x2f7d4a, [0, 5.9, -115]);
  box(electronics, [15, 2.4, 15], STEEL, [-2, 7.9, -121]);
  box(electronics, [13, 2, 10], INK, [-2, 7.7, -101]);
  for (const x of [-19, 0, 19]) box(electronics, [14, 14, 17], STEEL, [x, 13.7, -148]);
  box(electronics, [5, 8, 50], INK, [25, 10.7, -103]);

  // ---- Legs ----
  const motors = part('motors');
  const linkage = part('linkage');
  const legs = part('legs');
  // The diagonal pairs share a phase: that is what makes it a trot.
  const corners = [
    { side: 1, z: 92, phase: 0 },
    { side: -1, z: 92, phase: 0.5 },
    { side: 1, z: -124, phase: 0.5 },
    { side: -1, z: -124, phase: 0 },
  ].map(({ side, z, phase }) => {
    const at: Vec3 = [0, HIP_HEIGHT, z];
    const hipIn = (parent: THREE.Object3D) => {
      const group = new THREE.Group();
      group.position.set(...at).multiplyScalar(MM);
      parent.add(group);
      return group;
    };

    // Motor bay: a cage around the two motors.
    const cage = hipIn(body);
    for (const y of [-28, 28]) for (const x of [51, 81.5]) box(cage, [5, 4, 84], BODY, [side * x, y, 21]);
    for (const end of [-19, 61]) for (const x of [51, 81.5]) box(cage, [5, 52, 4], BODY, [side * x, 0, end]);
    for (const end of [-19, 61]) for (const y of [-28, 28]) box(cage, [25.5, 4, 4], BODY, [side * 66.25, y, end]);

    const drive = hipIn(motors);
    for (const [centre, height] of [[1, 0], [41, -20]]) {
      box(drive, [24, 44, 34], 0x55575e, [side * 66, 0, centre]);
      box(drive, [24.6, 7, 34.6], STEEL, [side * 66, 21, centre]);
      pin(drive, side, [centre === 1 ? 0 : HORN_AT[0], height], 7, 78, centre === 1 ? LAYER.femur : LAYER.horn, STEEL);
    }

    // Disc, turned by the lower motor and turning the shin.
    const links = hipIn(linkage);
    const disc = new THREE.Group();
    links.add(disc);
    const round = new THREE.Shape().absarc(0, 0, 44 * MM, 0, Math.PI * 2, false);
    round.holes.push(new THREE.Path().absarc(0, 0, 9 * MM, 0, Math.PI * 2, true));
    plate(disc, round, side, LAYER.disc, 3.5, DISC);
    pin(disc, side, polar(Math.PI, LEVER), 2.2, 98, 105, STEEL);
    pin(disc, side, polar(Math.PI + DISC_PIN_ANGLE, DISC_PIN), 2.2, 98, 105, STEEL);

    const horn = new THREE.Group();
    horn.position.set(0, HORN_AT[1] * MM, HORN_AT[0] * MM);
    links.add(horn);
    plate(horn, link(HORN, 9, 6), side, LAYER.horn, 3, BRASS);
    pin(horn, side, [HORN, 0], 2.2, 93, 105, STEEL);

    /** A thin rod with an eye at each end. */
    const rod = (length: number) => {
      const group = new THREE.Group();
      links.add(group);
      cylinder(group, 1.8, length - 18, STEEL, [side * LAYER.rod, 0, length / 2]).rotation.x = Math.PI / 2;
      for (const end of [0, length]) {
        pin(group, side, [end, 0], 5, 99, 105, INK);
        cylinder(group, 3, 13, INK, [side * LAYER.rod, 0, end ? length - 9 : 9]).rotation.x = Math.PI / 2;
      }
      return group;
    };
    const shortRod = rod(SHORT_ROD);
    const longRod = rod(FEMUR);

    const limb = hipIn(legs);
    const femur = new THREE.Group();
    limb.add(femur);
    plate(femur, link(FEMUR, 24, 11), side, LAYER.femur, 10.5, BODY);
    for (const [z, y] of [[0, 0], [9, 0], [-9, 0], [0, 9], [0, -9]] as Flat[]) pin(femur, side, [z, y], 2.6, 117, 118, STEEL);

    const shin = new THREE.Group();
    limb.add(shin);
    // Inner side carries on past the knee as the lever the long rod pulls.
    const inner = outline([[-LEVER - 7, -6], [-LEVER - 7, 6], [-8, 11], [34, 11], [34, -11], [-8, -11]]);
    plate(shin, inner, side, LAYER.disc, 3.5, SHIN);
    plate(shin, outline([[-12, -11], [-12, 11], [34, 11], [34, -11]]), side, LAYER.outer, 3.5, SHIN);
    plate(shin, outline([[34, -11], [34, 11], [TIBIA - 6, 9], [TIBIA - 6, -9]]), side, LAYER.disc, 27, SHIN);
    pin(shin, side, [0, 0], 4, 98, 123, STEEL);
    pin(shin, side, [-LEVER, 0], 2.2, 98, 105, STEEL);
    const sole = new THREE.Shape().absarc(TIBIA * MM, 0, FOOT * MM, -Math.PI / 2, Math.PI / 2, false);
    sole.lineTo((TIBIA - 14) * MM, FOOT * MM).lineTo((TIBIA - 14) * MM, -FOOT * MM);
    plate(shin, sole, side, LAYER.disc - 2, 31, ORANGE);

    const pose = (foot: Flat) => {
      const knee = meet(HIP, FEMUR, foot, TIBIA, -1);
      const shinAngle = angleOf(knee, foot);
      femur.rotation.x = -angleOf(HIP, knee);
      shin.position.set(0, knee[1] * MM, knee[0] * MM);
      shin.rotation.x = -shinAngle;
      // Disc lever and shin lever stay parallel, so the disc copies the shin's angle.
      disc.rotation.x = -shinAngle;
      const lever = polar(shinAngle + Math.PI, LEVER);
      longRod.position.set(0, lever[1] * MM, lever[0] * MM);
      longRod.rotation.x = -angleOf(HIP, knee);
      const discPin = polar(shinAngle + Math.PI + DISC_PIN_ANGLE, DISC_PIN);
      const hornEnd = meet(HORN_AT, HORN, discPin, SHORT_ROD, -1);
      horn.rotation.x = -angleOf(HORN_AT, hornEnd);
      shortRod.position.set(0, hornEnd[1] * MM, hornEnd[0] * MM);
      shortRod.rotation.x = -angleOf(hornEnd, discPin);
    };
    return { phase, pose, linkage: [0, 0] as Flat, trot: [0, 0] as Flat };
  });
  const applyPoses = () => corners.forEach((leg) => leg.pose(add(STAND, add(leg.linkage, leg.trot))));

  // ---- Ground marks that slide back under the feet ----
  const STRIDE = 32;
  const PERIOD = 1.15;
  const DUTY = 0.55;
  const SPACING = 46;
  const markMaterial = new THREE.MeshBasicMaterial({ color: INK, transparent: true, opacity: 0, depthWrite: false });
  const ground = new THREE.Group();
  ground.position.y = (GROUND - 0.6) * MM;
  root.add(ground);
  const markGeometry = new THREE.PlaneGeometry(330 * MM, 2.4 * MM).rotateX(-Math.PI / 2);
  const marks = Array.from({ length: 12 }, () => {
    const mark = new THREE.Mesh(markGeometry, markMaterial);
    ground.add(mark);
    return mark;
  });

  /** Lifts and swings one leg through its reach, to show the linkage working. */
  const linkageDemo = (seconds: number, strength: number) => {
    corners.forEach((leg, index) => {
      const time = seconds * 1.5 + index * 0.5;
      leg.linkage = [Math.sin(time) * 26 * strength, (1 - Math.cos(time * 1.3)) * 17 * strength];
    });
    applyPoses();
  };

  const gait: GaitState = { phases: [0, 0, 0, 0], duty: DUTY };
  const trotDemo = (seconds: number, strength: number) => {
    corners.forEach((leg, index) => {
      // Starts mid-stance, so the first step grows out of standing still.
      const phase = (seconds / PERIOD + leg.phase + DUTY / 2) % 1;
      gait.phases[index] = phase;
      if (phase < DUTY) leg.trot = [STRIDE * (1 - (2 * phase) / DUTY) * strength, 0];
      else {
        const swing = (phase - DUTY) / (1 - DUTY);
        leg.trot = [-STRIDE * Math.cos(swing * Math.PI) * strength, 30 * Math.sin(swing * Math.PI) ** 2 * strength];
      }
    });
    applyPoses();
    // Same speed as a planted foot, so feet never appear to slip.
    const travelled = (seconds * 2 * STRIDE) / (DUTY * PERIOD);
    const span = SPACING * marks.length;
    marks.forEach((mark, index) => {
      const z = THREE.MathUtils.euclideanModulo(index * SPACING - travelled, span) - span / 2;
      mark.position.z = z * MM;
      mark.scale.x = Math.max(0.001, THREE.MathUtils.smoothstep(span / 2 - Math.abs(z), 0, 110));
    });
    markMaterial.opacity = 0.3 * strength;
    ground.visible = strength > 0.003;
    return gait;
  };
  linkageDemo(0, 0);
  trotDemo(0, 0);

  return { root, demos: { linkage: linkageDemo, trot: trotDemo } };
}
