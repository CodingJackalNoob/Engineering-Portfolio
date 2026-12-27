/**
 * Scroll-driven 3D tours, keyed by project slug. Kept in code (not frontmatter)
 * so they apply to both local MDX and CMS-managed project records.
 */
export type Vec3 = [number, number, number];

export type TourStep = {
  title: string;
  body: string;
  /** Part ids to frame and highlight. Empty frames the whole model. */
  focus: string[];
  /** Camera direction, from the target towards the camera. */
  view: Vec3;
  /** Offsets from the assembled position, per part id. */
  explode?: Record<string, Vec3>;
  /** Framing distance multiplier (smaller is closer). */
  zoom?: number;
  /** Run the model's motion demo, and its voice panel, while this step is active. */
  animate?: boolean;
};

export type Tour = {
  /** Transparent renders of each part, bottom to top, for the home page and previews. */
  layers?: { src: string; lift: number }[];
  poster?: string;
  /** `procedural:<name>` for a built-in model, or a URL such as `/models/arm.glb`. */
  model: string;
  /** Every part id the tour moves or highlights. */
  parts: string[];
  note?: string;
  steps: TourStep[];
};

const lifted = { pieces: [0, 4.6, 0] as Vec3, board: [0, 3.2, 0] as Vec3 };

export const tours: Record<string, Tour> = {
  'wizard-chess': {
    model: 'procedural:wizard-chess',
    poster: '/images/projects/wizard-chess/model.webp',
    layers: [
      { src: '/images/projects/wizard-chess/layer-base.webp', lift: 0 },
      { src: '/images/projects/wizard-chess/layer-controller.webp', lift: 0.1 },
      { src: '/images/projects/wizard-chess/layer-motion.webp', lift: 0.17 },
      { src: '/images/projects/wizard-chess/layer-electromagnet.webp', lift: 0.21 },
      { src: '/images/projects/wizard-chess/layer-front.webp', lift: 0 },
      { src: '/images/projects/wizard-chess/layer-board.webp', lift: 0.32 },
      { src: '/images/projects/wizard-chess/layer-pieces.webp', lift: 0.42 },
    ],
    parts: ['pieces', 'board', 'motion', 'electromagnet', 'controller', 'base'],
    note: 'Concept model for illustration. Not build CAD.',
    steps: [
      { title: 'A board that plays itself', body: 'From above it looks like an ordinary chess set. The motors and wiring stay out of view underneath. Scroll to take it apart.', focus: [], view: [0.7, 0.75, 1], zoom: 1 },
      { title: 'Board and pieces', body: 'The pieces sit on top and are dragged from square to square by a magnetic field coming up through the board.', focus: ['pieces', 'board'], view: [-0.6, 0.55, 1], explode: { pieces: [0, 2.2, 0], board: [0, 0.6, 0] }, zoom: 0.95 },
      { title: 'Belt-driven XY carriage', body: 'Lift the board and there is a plotter. Belts move a gantry along one axis and a carriage across it, so the magnet can reach any square.', focus: ['motion'], view: [0.45, 0.95, 0.8], explode: lifted, zoom: 0.9 },
      { title: 'Electromagnet', body: 'The carriage holds an electromagnet. Switched on, it picks up a piece through the board. Switched off, it lets go.', focus: ['electromagnet'], view: [0.8, 0.4, 0.75], explode: { ...lifted, electromagnet: [0, 1.1, 0] }, zoom: 1.7 },
      { title: 'Arduino Uno', body: 'An Arduino Uno runs the C++ firmware that drives the carriage and switches the magnet.', focus: ['controller'], view: [0.55, 0.9, 0.55], explode: { ...lifted, controller: [2.6, 0.5, 0] }, zoom: 1.5 },
      { title: 'Say the move', body: 'Speak a move out loud. Speech recognition turns it into text, the text becomes two squares, and the magnet drags the piece from one to the other.', focus: [], view: [-0.6, 1.1, 0.8], explode: { board: [0, 3, 0], pieces: [0, 3, 0] }, animate: true, zoom: 1.08 },
    ],
  },
};
