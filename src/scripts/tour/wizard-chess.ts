import * as THREE from 'three';

/** What the voice panel shows at a moment in the demo. */
export type VoiceState = {
  phrase: string;
  from: string;
  to: string;
  /** Loudness 0..1, share of the phrase recognised 0..1, share of the move done 0..1. */
  level: number;
  heard: number;
  moved: number;
};

export type TourModel = {
  root: THREE.Object3D;
  /** Optional motion demo. `strength` blends from rest (0) to running (1). */
  animate?: (seconds: number, strength: number) => VoiceState;
};

const PAPER = 0xf4f1ea;
const INK = 0x1b1b1d;
const ORANGE = 0xff4d00;
const STEEL = 0x9a9ca0;

export function buildWizardChess(): TourModel {
  const root = new THREE.Group();
  const edgeMaterial = new THREE.LineBasicMaterial({ color: INK, transparent: true, opacity: 0.45 });

  const materials = new Map<number, THREE.MeshStandardMaterial>();
  const materialFor = (color: number) => {
    let material = materials.get(color);
    if (!material) { material = new THREE.MeshStandardMaterial({ color, roughness: 0.62, metalness: 0.08 }); materials.set(color, material); }
    return material;
  };

  const mesh = (parent: THREE.Object3D, geometry: THREE.BufferGeometry, color: number, position: [number, number, number], outline = true) => {
    const item = new THREE.Mesh(geometry, materialFor(color));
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
  // One draw call per colour. Light square on each player's right.
  const tile = new THREE.BoxGeometry(1, 0.05, 1);
  const placement = new THREE.Matrix4();
  for (const light of [0, 1]) {
    const tiles = new THREE.InstancedMesh(tile, materialFor(light ? PAPER : 0x3a3a3d), 32);
    let count = 0;
    for (let file = 0; file < 8; file += 1) {
      for (let rank = 0; rank < 8; rank += 1) {
        if (((file + rank) % 2 === 0) !== Boolean(light)) continue;
        const [x, z] = square(file, rank);
        tiles.setMatrixAt(count, placement.makeTranslation(x, 0.005, z));
        count += 1;
      }
    }
    board.add(tiles);
  }
  // Start and end squares of the spoken move.
  const marks = [0, 1].map(() => {
    const material = new THREE.MeshBasicMaterial({ color: ORANGE, transparent: true, opacity: 0 });
    material.userData.baseOpacity = 0;
    const mark = new THREE.Mesh(new THREE.PlaneGeometry(0.94, 0.94), material);
    mark.rotation.x = -Math.PI / 2;
    mark.position.y = 0.036;
    board.add(mark);
    return mark;
  });

  const pieces = part('pieces');
  // Bases are slim enough for a piece to pass between two others half a square away.
  const BASE_SCALE = 0.73;
  const profiles: Record<string, [number, number][]> = {
    pawn: [[0, 0], [0.3, 0], [0.3, 0.09], [0.12, 0.2], [0.09, 0.45], [0.18, 0.55], [0.15, 0.7], [0, 0.76]],
    rook: [[0, 0], [0.34, 0], [0.34, 0.1], [0.2, 0.22], [0.18, 0.65], [0.26, 0.7], [0.26, 0.92], [0, 0.92]],
    knight: [[0, 0], [0.34, 0], [0.34, 0.1], [0.17, 0.25], [0.15, 0.55], [0, 0.55]],
    bishop: [[0, 0], [0.33, 0], [0.33, 0.1], [0.14, 0.26], [0.1, 0.65], [0.2, 0.85], [0.1, 1.08], [0, 1.14]],
    queen: [[0, 0], [0.36, 0], [0.36, 0.11], [0.16, 0.28], [0.11, 0.9], [0.25, 1.15], [0.1, 1.2], [0, 1.32]],
    king: [[0, 0], [0.37, 0], [0.37, 0.11], [0.17, 0.3], [0.13, 0.95], [0.24, 1.2], [0.07, 1.26], [0.07, 1.45], [0, 1.45]],
  };
  const order = ['rook', 'knight', 'bishop', 'queen', 'king', 'bishop', 'knight', 'rook'];
  const geometries = Object.fromEntries(Object.entries(profiles).map(([name, points]) => [name, new THREE.LatheGeometry(points.map(([x, y]) => new THREE.Vector2(x * BASE_SCALE, y)), 24)]));
  const knights: Record<string, THREE.Object3D> = {};
  const addPiece = (kind: string, file: number, rank: number, color: number) => {
    const [x, z] = square(file, rank);
    const item = mesh(pieces, geometries[kind], color, [x, 0.04, z], false);
    if (kind === 'knight') box(item, [0.17, 0.34, 0.4], color, [0, 0.66, 0.07]).rotation.x = 0.35;
    return item;
  };
  order.forEach((kind, file) => {
    const white = addPiece(kind, file, 7, PAPER);
    addPiece('pawn', file, 6, PAPER);
    addPiece('pawn', file, 1, ORANGE);
    const orange = addPiece(kind, file, 0, ORANGE);
    if (file === 6) knights.white = white;
    if (file === 1) knights.orange = orange;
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
  pole.material = new THREE.MeshStandardMaterial({ color: STEEL, emissive: ORANGE, emissiveIntensity: 0 });
  (pole.material as THREE.Material).userData.baseOpacity = 1;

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

  // Motion demo: four spoken knight moves that end where they started, so the loop has no seam.
  const at = (name: string) => new THREE.Vector2(...square(name.charCodeAt(0) - 97, 8 - Number(name[1])));
  const script = [
    { piece: 'white', phrase: 'Knight to f3', from: 'g1', to: 'f3' },
    { piece: 'orange', phrase: 'Knight to c6', from: 'b8', to: 'c6' },
    { piece: 'white', phrase: 'Knight to g1', from: 'f3', to: 'g1' },
    { piece: 'orange', phrase: 'Knight to b8', from: 'c6', to: 'b8' },
  ].map((move) => {
    const start = at(move.from);
    const end = at(move.to);
    // Slide along the lines between squares, with rounded corners, so nothing is knocked over.
    const lane = (start.x + end.x) / 2;
    const side = Math.sign(end.x - start.x);
    const along = Math.sign(end.y - start.y);
    const bend = 0.32;
    const path = new THREE.Path().moveTo(start.x, start.y)
      .lineTo(lane - side * bend, start.y).quadraticCurveTo(lane, start.y, lane, start.y + along * bend)
      .lineTo(lane, end.y - along * bend).quadraticCurveTo(lane, end.y, lane + side * bend, end.y)
      .lineTo(end.x, end.y);
    return { ...move, start, end, path };
  });
  const LISTEN = 1.9;
  const APPROACH = 1.3;
  const GRIP = 0.35;
  const DRAG = 2.1;
  const RELEASE = 0.55;
  const MOVE = LISTEN + APPROACH + GRIP + DRAG + RELEASE;
  const ease = (t: number) => THREE.MathUtils.smootherstep(t, 0, 1);
  const carriageAt = new THREE.Vector2();
  const pieceAt = new THREE.Vector2();
  const voice: VoiceState = { phrase: script[0].phrase, from: script[0].from, to: script[0].to, level: 0, heard: 0, moved: 0 };

  const animate = (seconds: number, strength: number) => {
    const index = Math.floor(seconds / MOVE) % script.length;
    const time = seconds % MOVE;
    const move = script[index];
    // The first approach starts at centre; later ones start where the last move ended.
    const parked = seconds < MOVE ? carriageAt.set(0, 0) : carriageAt.copy(script[(index + script.length - 1) % script.length].end);
    const approach = ease((time - LISTEN) / APPROACH);
    const travel = ease((time - LISTEN - APPROACH - GRIP) / DRAG);
    const grip = ease((time - LISTEN - APPROACH) / GRIP) * (1 - ease((time - LISTEN - APPROACH - GRIP - DRAG) / GRIP));
    if (travel > 0) carriageAt.copy(move.path.getPointAt(travel, pieceAt));
    else { parked.lerp(move.start, approach); pieceAt.copy(move.start); }
    carriageAt.multiplyScalar(strength);

    gantry.position.z = carriageAt.y;
    carriage.position.x = carriageAt.x;
    head.position.set(carriageAt.x, 0, carriageAt.y);
    (pole.material as THREE.MeshStandardMaterial).emissiveIntensity = grip * strength * 1.4;

    for (const [name, home] of [['white', script[0].start], ['orange', script[1].start]] as const) {
      const previous = script.slice(0, index).filter((item) => item.piece === name).at(-1);
      const spot = move.piece === name ? pieceAt : previous?.end ?? home;
      knights[name].position.x = THREE.MathUtils.lerp(home.x, spot.x, strength);
      knights[name].position.z = THREE.MathUtils.lerp(home.y, spot.y, strength);
    }
    const shown = ease((time - 1.35) / 0.4) * (1 - ease((time - MOVE + RELEASE) / RELEASE)) * strength;
    marks.forEach((mark, side) => {
      const spot = side ? move.end : move.start;
      mark.position.x = spot.x;
      mark.position.z = spot.y;
      mark.material.userData.baseOpacity = shown * (side ? 0.85 : 0.4);
    });

    voice.phrase = move.phrase;
    voice.from = move.from;
    voice.to = move.to;
    const speaking = ease(time / 0.25) * (1 - ease((time - 1.2) / 0.35));
    voice.level = speaking * (0.6 + 0.4 * Math.sin(time * 9) * Math.sin(time * 3.7 + 1));
    voice.heard = THREE.MathUtils.clamp((time - 0.45) / 1, 0, 1);
    voice.moved = travel;
    return voice;
  };
  animate(0, 0);

  return { root, animate };
}
