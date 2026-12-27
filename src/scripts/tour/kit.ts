import * as THREE from 'three';
import type { Vec3 } from '../../lib/tours';
import type { TargetName } from '../../lib/tours/targets';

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

/** What the camera panel shows at a moment in the demo. */
export type VisionState = {
  target: TargetName;
  /** Where the target sits in the picture: -1 is the left edge, 1 the right. */
  x: number;
  /** How visible the target is, and how firmly it is recognised, 0..1. */
  shown: number;
  found: number;
  centred: boolean;
};

/** What the footfall panel shows: how far each leg is through its step, and the share spent on the ground. */
export type GaitState = {
  /** 0..1 for front left, front right, rear left, rear right. */
  phases: number[];
  duty: number;
};

export type TourModel = {
  root: THREE.Object3D;
  /** Motion demos by name. `strength` blends from rest (0) to running (1). */
  demos?: {
    voice?: (seconds: number, strength: number) => VoiceState;
    vision?: (seconds: number, strength: number) => VisionState;
    motors?: (seconds: number, strength: number) => void;
    linkage?: (seconds: number, strength: number) => void;
    trot?: (seconds: number, strength: number) => GaitState;
  };
};

export const PAPER = 0xf4f1ea;
export const INK = 0x1b1b1d;
export const ORANGE = 0xff4d00;
export const STEEL = 0x9a9ca0;

/** Outlined solids in the portfolio's style. `unit` scales every size and position given. */
export function createKit(unit = 1) {
  const root = new THREE.Group();
  const edgeMaterial = new THREE.LineBasicMaterial({ color: INK, transparent: true, opacity: 0.45 });
  const materials = new Map<number, THREE.MeshStandardMaterial>();
  const materialFor = (color: number) => {
    let material = materials.get(color);
    if (!material) { material = new THREE.MeshStandardMaterial({ color, roughness: 0.62, metalness: 0.08 }); materials.set(color, material); }
    return material;
  };
  /** Adds a geometry that is already in model units. */
  const mesh = (parent: THREE.Object3D, geometry: THREE.BufferGeometry, color: number, position: Vec3 = [0, 0, 0], outline = true) => {
    const item = new THREE.Mesh(geometry, materialFor(color));
    item.position.set(...position).multiplyScalar(unit);
    if (outline) item.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 30), edgeMaterial));
    parent.add(item);
    return item;
  };
  const box = (parent: THREE.Object3D, [x, y, z]: Vec3, color: number, position: Vec3) =>
    mesh(parent, new THREE.BoxGeometry(x * unit, y * unit, z * unit), color, position);
  const cylinder = (parent: THREE.Object3D, radius: number, height: number, color: number, position: Vec3) =>
    mesh(parent, new THREE.CylinderGeometry(radius * unit, radius * unit, height * unit, 28), color, position);
  const part = (name: string, parent: THREE.Object3D = root) => {
    const group = new THREE.Group();
    group.name = name;
    parent.add(group);
    return group;
  };
  return { root, materialFor, mesh, box, cylinder, part };
}

export const ease = (t: number) => THREE.MathUtils.smootherstep(t, 0, 1);
