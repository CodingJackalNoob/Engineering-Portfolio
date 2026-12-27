/** Things the blimp's camera looks for, drawn once for both the 3D scene and the camera panel. */
export type TargetName = 'tag' | 'hand' | 'face';

// White cells of the AprilTag's 6 by 6 payload, row by row.
const payload = (0xd5d628584).toString(2).padStart(36, '0');
const cells = [...payload].flatMap((bit, index) => (bit === '1' ? [`M${(index % 6) + 2} ${Math.floor(index / 6) + 2}h1v1h-1z`] : [])).join('');

const line = 'fill="none" stroke="#171719" stroke-width=".42" stroke-linecap="round" stroke-linejoin="round"';
export const targets: Record<TargetName, { label: string; art: string }> = {
  tag: { label: 'AprilTag', art: `<path fill="#171719" d="M1 1h8v8H1z"/><path fill="#fff" d="${cells}"/>` },
  hand: { label: 'Hand', art: `<path ${line} d="M3.5 5.9V2.9a.55.55 0 0 1 1.1 0V5M4.6 5V2a.55.55 0 0 1 1.1 0v3M5.7 5V2.5a.55.55 0 0 1 1.1 0v2.9M6.8 5.4V3.7a.55.55 0 0 1 1.1 0v2.9c0 1.500-1 2.500-2.500 2.500-1.400 0-2.100-.6-2.800-1.800L1.700 5.900a.58.58 0 0 1 .95-.65l.85.95"/>` },
  face: { label: 'Face', art: `<path ${line} d="M5 1.300c2 0 3 1.500 3 3.500S6.700 8.700 5 8.700 2 6.800 2 4.800s1-3.500 3-3.500zM3.800 4.300v.3M6.200 4.300v.3M5 4.700v1M3.900 6.700c.7.6 1.500.6 2.200 0"/>` },
};

export const targetSvg = (name: TargetName, size: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 10 10"><path fill="#fff" d="M0 0h10v10H0z"/>${targets[name].art}</svg>`;
