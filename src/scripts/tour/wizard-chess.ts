import * as THREE from 'three';

export type TourModel = {
  root: THREE.Object3D;
  /** Optional motion demo. `strength` blends from rest (0) to running (1). */
  animate?: (seconds: number, strength: number) => void;
};

const PAPER = 0xf4f1ea;
const INK = 0x1b1b1d;
const ORANGE = 0xff4d00;
const STEEL = 0x9a9ca0;

export function buildWizardChess(): TourModel {
  const root = new THREE.Group();
  const edgeMaterial = new THREE.LineBasicMaterial({ color: INK, transparent: true, opacity: 0.45 });

  const mesh = (parent: THREE.Object3D, geometry: THREE.BufferGeometry, color: number, position: [number, number, number], outline = true) => {
    const item = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: 0.62, metalness: 0.08 }));
    item.position.set(...position);
    if (outline) item.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 30), edgeMaterial));
    parent.add(item);
    return item;
  };
  const box = (parent: THREE.Object3D, size: [number, number, number], color: number, position: [number, number, number]) =>
    mesh(parent, new THREE.BoxGeometry(...size), color, position);
  const cylinder = (parent: THREE.Object3D, radius: number, height: number, color: number, position: [number, number, number]) =>
    mesh(parent, new THREE.CylinderGeometry(radius, radius, height, 28), color, position);
  const part = (name: string) => {
    const group = new THREE.Group();
    group.name = name;
    root.add(group);
    return group;
  };
  const square = (file: number, rank: number): [number, number] => [file - 3.5, rank - 3.5];

  const board = part('board');
  box(board, [10, 0.22, 10], 0x8a5a3b, [0, -0.13, 0]);
  for (let file = 0; file < 8; file += 1) {
    for (let rank = 0; rank < 8; rank += 1) {
      const [x, z] = square(file, rank);
      mesh(board, new THREE.BoxGeometry(1, 0.05, 1), (file + rank) % 2 ? PAPER : 0x3a3a3d, [x, 0.005, z], false);
    }
  }

  const pieces = part('pieces');
  const profiles: Record<string, [number, number][]> = {
    pawn: [[0, 0], [0.3, 0], [0.3, 0.09], [0.12, 0.2], [0.09, 0.45], [0.18, 0.55], [0.15, 0.7], [0, 0.76]],
    rook: [[0, 0], [0.34, 0], [0.34, 0.1], [0.2, 0.22], [0.18, 0.65], [0.26, 0.7], [0.26, 0.92], [0, 0.92]],
    knight: [[0, 0], [0.34, 0], [0.34, 0.1], [0.17, 0.25], [0.15, 0.55], [0, 0.55]],
    bishop: [[0, 0], [0.33, 0], [0.33, 0.1], [0.14, 0.26], [0.1, 0.65], [0.2, 0.85], [0.1, 1.08], [0, 1.14]],
    queen: [[0, 0], [0.36, 0], [0.36, 0.11], [0.16, 0.28], [0.11, 0.9], [0.25, 1.15], [0.1, 1.2], [0, 1.32]],
    king: [[0, 0], [0.37, 0], [0.37, 0.11], [0.17, 0.3], [0.13, 0.95], [0.24, 1.2], [0.07, 1.26], [0.07, 1.45], [0, 1.45]],
  };
  const order = ['rook', 'knight', 'bishop', 'queen', 'king', 'bishop', 'knight', 'rook'];
  const geometries = Object.fromEntries(Object.entries(profiles).map(([name, points]) => [name, new THREE.LatheGeometry(points.map(([x, y]) => new THREE.Vector2(x, y)), 20)]));
  let mover!: THREE.Object3D;
  const addPiece = (kind: string, file: number, rank: number, color: number) => {
    const [x, z] = square(file, rank);
    const item = mesh(pieces, geometries[kind], color, [x, 0.04, z], false);
    if (kind === 'knight') box(item, [0.2, 0.34, 0.46], color, [0, 0.66, 0.07]).rotation.x = 0.35;
    return item;
  };
  order.forEach((kind, file) => {
    const white = addPiece(kind, file, 7, PAPER);
    addPiece('pawn', file, 6, PAPER);
    addPiece('pawn', file, 1, ORANGE);
    addPiece(kind, file, 0, ORANGE);
    if (file === 6) mover = white;
  });

  const motion = part('motion');
  for (const x of [-4.2, 4.2]) {
    cylinder(motion, 0.11, 9, STEEL, [x, -1.7, 0]).rotation.x = Math.PI / 2;
    box(motion, [0.04, 0.16, 8.8], INK, [x + Math.sign(x) * 0.28, -1.7, 0]);
    for (const z of [-4.55, 4.55]) box(motion, [0.6, 0.55, 0.3], INK, [x, -1.8, z]);
    box(motion, [0.75, 0.75, 0.75], 0x46474c, [x + Math.sign(x) * 0.28, -2.3, -4.45]);
    cylinder(motion, 0.2, 0.34, STEEL, [x + Math.sign(x) * 0.28, -1.75, -4.45]);
  }
  const gantry = new THREE.Group();
  motion.add(gantry);
  for (const z of [-0.28, 0.28]) cylinder(gantry, 0.08, 8.4, STEEL, [0, -1.7, z]).rotation.z = Math.PI / 2;
  for (const x of [-4.2, 4.2]) box(gantry, [0.45, 0.4, 0.95], ORANGE, [x, -1.7, 0]);
  box(gantry, [8.2, 0.09, 0.04], INK, [0, -1.45, 0]);
  const carriage = new THREE.Group();
  gantry.add(carriage);
  box(carriage, [0.95, 0.34, 0.95], ORANGE, [0, -1.6, 0]);

  const magnet = part('electromagnet');
  const head = new THREE.Group();
  magnet.add(head);
  cylinder(head, 0.36, 0.1, INK, [0, -1.36, 0]);
  cylinder(head, 0.26, 0.55, 0xb8742e, [0, -1.04, 0]);
  for (let ring = 0; ring < 6; ring += 1) {
    mesh(head, new THREE.TorusGeometry(0.265, 0.022, 8, 36), 0x8f531c, [0, -1.25 + ring * 0.085, 0], false).rotation.x = Math.PI / 2;
  }
  cylinder(head, 0.36, 0.1, INK, [0, -0.72, 0]);
  const pole = cylinder(head, 0.15, 0.14, STEEL, [0, -0.61, 0]);

  const controller = part('controller');
  const uno = new THREE.Group();
  uno.position.set(2.2, -2.75, 2.4);
  controller.add(uno);
  box(uno, [2.4, 0.12, 1.8], 0x0f7c86, [0, 0, 0]);
  box(uno, [0.55, 0.42, 0.55], STEEL, [-1, 0.27, -0.42]);
  box(uno, [0.6, 0.38, 0.42], INK, [-1, 0.25, 0.48]);
  box(uno, [0.95, 0.2, 0.34], INK, [0.35, 0.16, 0.14]);
  for (const z of [-0.77, 0.77]) box(uno, [1.55, 0.26, 0.14], INK, [0.25, 0.19, z]);
  cylinder(uno, 0.13, 0.3, STEEL, [-0.35, 0.21, -0.35]);

  const base = part('base');
  box(base, [10, 0.2, 10], 0xd8d3c8, [0, -3.0, 0]);
  for (const x of [-4.95, 4.95]) box(base, [0.1, 2.66, 10], 0xd8d3c8, [x, -1.57, 0]);
  for (const z of [-4.95, 4.95]) box(base, [9.8, 2.66, 0.1], 0xd8d3c8, [0, -1.57, z]);

  // Motion demo: white's king-side knight travels g8 -> f6.
  const rest = new THREE.Vector2(0.5, -0.5);
  const from = new THREE.Vector2(...square(6, 7));
  const to = new THREE.Vector2(...square(5, 5));
  // Knights slide along the square edges so they pass between other pieces.
  const route = [from, new THREE.Vector2(from.x - 0.5, from.y), new THREE.Vector2(to.x + 0.5, to.y), to];
  const lengths = route.slice(1).map((point, index) => point.distanceTo(route[index]));
  const total = lengths.reduce((sum, value) => sum + value, 0);
  const position = new THREE.Vector2();
  const along = (t: number) => {
    let distance = t * total;
    for (let index = 0; index < lengths.length; index += 1) {
      if (distance <= lengths[index]) return position.lerpVectors(route[index], route[index + 1], distance / lengths[index]);
      distance -= lengths[index];
    }
    return position.copy(to);
  };
  const smooth = (t: number) => THREE.MathUtils.smoothstep(t, 0, 1);
  const carriageAt = new THREE.Vector2();

  const animate = (seconds: number, strength: number) => {
    const t = strength > 0.01 ? (seconds % 7) / 7 : 0;
    let piece = from;
    let magnetOn = false;
    if (t < 0.2) carriageAt.lerpVectors(rest, from, smooth(t / 0.2));
    else if (t < 0.7) { piece = along(smooth((t - 0.25) / 0.4)); carriageAt.copy(piece); magnetOn = t > 0.23 && t < 0.67; }
    else if (t < 0.85) { piece = to; carriageAt.lerpVectors(to, rest, smooth((t - 0.7) / 0.15)); }
    else { piece = to; carriageAt.copy(rest); }
    carriageAt.lerpVectors(rest, carriageAt, strength);
    gantry.position.z = carriageAt.y;
    carriage.position.x = carriageAt.x;
    head.position.set(carriageAt.x, 0, carriageAt.y);
    mover.position.x = THREE.MathUtils.lerp(from.x, piece.x, strength);
    mover.position.z = THREE.MathUtils.lerp(from.y, piece.y, strength);
    const material = (pole as THREE.Mesh).material as THREE.MeshStandardMaterial;
    material.emissive.setHex(magnetOn ? ORANGE : 0);
  };
  animate(0, 0);

  return { root, animate };
}
