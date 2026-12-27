import type { PublicMediaAssignment } from './cms/media';
import { tours } from './tours';

export type Photo = {
  src: string;
  srcSet?: string;
  width: number;
  height: number;
  alt: string;
  /** Where or what the photo is from. */
  title: string;
  date?: string;
  caption?: string;
  /** CSS object-position. */
  focus?: string;
};

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

export function fromLibrary(assignments: PublicMediaAssignment[]): Photo[] {
  return assignments.filter((item) => item.displaySettings.visible !== false).map((item) => {
    const title = text(item.displaySettings.title);
    return {
      src: item.media.url,
      srcSet: item.media.srcSet || undefined,
      width: item.media.width ?? 4,
      height: item.media.height ?? 3,
      alt: item.alt || title || item.caption,
      title,
      date: text(item.displaySettings.date) || undefined,
      caption: item.caption || undefined,
      focus: `${item.focalX * 100}% ${item.focalY * 100}%`,
    };
  });
}

// Shown only until photos are added in the dashboard: views of the Wizard Chess model.
const shot = (name: string, width: number, height: number, title: string, alt: string): Photo => ({ src: `/images/about/workbench/${name}.webp`, width, height, alt, title });
const shots = {
  whole: shot('whole', 952, 714, 'Wizard Chess, all closed up', 'Model of the chessboard with its case closed'),
  pieces: shot('pieces', 812, 609, 'Pieces in place', 'Orange and white chess pieces on the board'),
  lift: shot('lift', 952, 714, 'Board and pieces', 'Chess pieces lifted off the board'),
  open: shot('open', 616, 826, 'Lid coming off', 'The board raised above the case and controller'),
  magnet: shot('magnet', 952, 714, 'The electromagnet', 'Copper-wound electromagnet on its carriage'),
  closeup: shot('closeup', 588, 784, 'Magnet and carriage', 'Electromagnet beside the orange carriage block'),
  wiring: shot('wiring', 952, 714, 'Rail over the Arduino', 'Orange carriage on a rail above the Arduino'),
  corner: shot('corner', 640, 480, 'White to move', 'White rook in the near corner of the board'),
  backRank: shot('back-rank', 640, 480, 'Orange back rank', 'Row of orange chess pieces'),
  frontRank: shot('front-rank', 640, 480, 'White back rank', 'Row of white chess pieces at the board edge'),
  lifting: shot('lifting', 640, 862, 'Pieces lifting off', 'Orange pieces rising above the board'),
  floating: shot('floating', 640, 480, 'Off the board', 'Orange pieces floating clear of the board'),
  layers: shot('layers', 640, 480, 'Layer by layer', 'Pieces, board and case separated'),
  gap: shot('gap', 640, 853, 'Pieces, then board', 'Gap between the pieces and the board'),
  coil: shot('coil', 640, 846, 'Copper windings', 'Close-up of the electromagnet coil'),
  target: shot('target', 640, 856, 'Target square', 'Board with one square lit orange'),
  knight: shot('knight', 640, 480, "King's side", 'White pieces in the corner of the board'),
  rail: shot('rail', 640, 480, 'Carriage rail', 'Orange carriage on its rail beside the board'),
  landing: shot('landing', 640, 480, 'Knight on the move', 'White knight passing between two lit squares'),
  move: shot('move', 952, 714, 'Say the move', 'The board mid-move with a target square lit orange'),
};
export const standInWall = [
  shots.whole, shots.lifting, shots.magnet, shots.backRank, shots.target, shots.lift, shots.rail, shots.corner,
  shots.open, shots.landing, shots.wiring, shots.coil,
  shots.floating, shots.closeup, shots.move, shots.frontRank, shots.gap, shots.pieces, shots.knight, shots.layers,
];
const steps = tours['wizard-chess'].steps;
export const standInPostcards: Photo[] = [shots.move, shots.pieces, shots.magnet, shots.wiring, shots.whole].map((photo, index) => {
  const step = steps[[5, 1, 3, 2, 0][index]];
  // The tour's own words, minus its scrolling instruction.
  return { ...photo, title: step.title, caption: step.body.replace(' Scroll to take it apart.', '') };
});
