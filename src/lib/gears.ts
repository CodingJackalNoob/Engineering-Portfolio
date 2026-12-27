/**
 * Involute spur gears. Everything is measured in modules (pitch diameter = teeth),
 * so any two gears drawn with the same `--m` CSS length mesh exactly.
 * Paths are generated at build time; the browser only rotates them.
 */
const TAU = Math.PI * 2;
const PRESSURE = (20 * Math.PI) / 180;
const involute = (angle: number) => Math.tan(angle) - angle;
const point = (radius: number, angle: number) => `${(radius * Math.cos(angle)).toFixed(3)} ${(radius * Math.sin(angle)).toFixed(3)}`;

export const ADDENDUM = 1;
export const RACK_TEETH = 130;
export const RACK_PITCH = Math.PI;

export function gearOutline(teeth: number) {
  const pitch = teeth / 2;
  const base = pitch * Math.cos(PRESSURE);
  const tip = pitch + ADDENDUM;
  const root = pitch - 1.2;
  // Half the tooth's angular thickness at a radius, with a little backlash.
  const half = (radius: number) => Math.PI / (2 * teeth) - 0.05 / pitch + involute(PRESSURE) - involute(Math.acos(Math.min(1, base / Math.max(radius, base))));
  const flank = [root, ...[0, 0.3, 0.65, 1].map((t) => Math.max(root, base) + (tip - Math.max(root, base)) * t)];
  const parts: string[] = [];
  for (let tooth = 0; tooth < teeth; tooth += 1) {
    const centre = (tooth / teeth) * TAU;
    for (const radius of flank) parts.push(point(radius, centre - half(radius)));
    for (const radius of [...flank].reverse()) parts.push(point(radius, centre + half(radius)));
  }
  return `M${parts.join('L')}Z`;
}

/** Rounded windows between the spokes. */
export function gearWindows(inner: number, outer: number, count: number, spoke: number) {
  const corner = Math.min(0.9, (outer - inner) / 3);
  let path = '';
  for (let index = 0; index < count; index += 1) {
    const middle = ((index + 0.5) / count) * TAU;
    const span = (radius: number) => Math.PI / count - spoke / (2 * radius);
    const at = (radius: number, side: number, inset = 0) => point(radius, middle + side * (span(radius) - inset / radius));
    path += `M${at(inner, -1, corner)}Q${at(inner, -1)} ${at(inner + corner, -1)}L${at(outer - corner, -1)}Q${at(outer, -1)} ${at(outer, -1, corner)}`
      + `A${outer} ${outer} 0 0 1 ${at(outer, 1, corner)}Q${at(outer, 1)} ${at(outer - corner, 1)}L${at(inner + corner, 1)}Q${at(inner, 1)} ${at(inner, 1, corner)}`
      + `A${inner} ${inner} 0 0 0 ${at(inner, -1, corner)}Z`;
  }
  return path;
}

export const circle = (radius: number) => `M${radius} 0A${radius} ${radius} 0 1 0 ${-radius} 0A${radius} ${radius} 0 1 0 ${radius} 0Z`;

export function rackPath(depth: number) {
  const slope = Math.tan(PRESSURE);
  let path = `M0 ${depth}L0 2.2`;
  for (let tooth = 0; tooth < RACK_TEETH; tooth += 1) {
    const centre = (tooth + 0.5) * RACK_PITCH;
    const quarter = RACK_PITCH / 4 - 0.03;
    path += `L${(centre - quarter - 1.2 * slope).toFixed(3)} 2.2L${(centre - quarter + slope).toFixed(3)} 0L${(centre + quarter - slope).toFixed(3)} 0L${(centre + quarter + 1.2 * slope).toFixed(3)} 2.2`;
  }
  return `${path}L${(RACK_TEETH * RACK_PITCH).toFixed(3)} 2.2V${depth}Z`;
}

export type TrainGear = {
  teeth: number;
  /** Index of the gear this one meshes with. Omit for the first gear. */
  with?: number;
  /** Direction from that gear to this one, in degrees (0 = right, 90 = down). */
  angle?: number;
};
export type PlacedGear = { teeth: number; x: number; y: number; phase: number; direction: 1 | -1 };

/** Positions a train and sets each gear's phase so teeth fall into gaps. */
export function placeTrain(gears: TrainGear[], firstPhase = 0): PlacedGear[] {
  const placed: PlacedGear[] = [];
  for (const gear of gears) {
    const driver = gear.with === undefined ? undefined : placed[gear.with];
    if (!driver) { placed.push({ teeth: gear.teeth, x: 0, y: 0, phase: firstPhase, direction: 1 }); continue; }
    const angle = gear.angle ?? 0;
    const distance = (driver.teeth + gear.teeth) / 2;
    const offset = ((angle - driver.phase) * driver.teeth) / 360;
    placed.push({
      teeth: gear.teeth,
      x: driver.x + distance * Math.cos((angle * Math.PI) / 180),
      y: driver.y + distance * Math.sin((angle * Math.PI) / 180),
      phase: (angle + 180 - ((0.5 - offset) * 360) / gear.teeth) % 360,
      direction: driver.direction === 1 ? -1 : 1,
    });
  }
  return placed;
}
