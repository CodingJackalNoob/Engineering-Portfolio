/**
 * Scroll-driven 3D tours, keyed by project slug. Kept in code (not frontmatter)
 * so they apply to both local MDX and CMS-managed project records.
 */
export type Vec3 = [number, number, number];

/** Motion demos a model can run. `voice`, `vision` and `trot` also have a panel in the step's card. */
export type Demo = 'voice' | 'vision' | 'motors' | 'linkage' | 'trot';

export type TourStep = {
  title: string;
  body: string;
  /** Part ids to frame and highlight. Empty frames the whole model. */
  focus: string[];
  /** Part ids to frame, when that differs from what is highlighted. */
  frame?: string[];
  /** Camera direction, from the target towards the camera. */
  view: Vec3;
  /** Offsets from the assembled position, per part id. */
  explode?: Record<string, Vec3>;
  /** Part ids to fade out completely, so they never block the camera. */
  hide?: string[];
  /** Framing distance multiplier (smaller is closer). */
  zoom?: number;
  /** Motion demo to run while this step is active. */
  animate?: Demo;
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

// The balloon and its hooks out of the way.
const aloft = { envelope: [0, 9, 0] as Vec3, hooks: [0, 9, 0] as Vec3 };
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
      { title: 'Belt-driven XY carriage', body: 'Lift the board and there is a plotter. Belts move a gantry along one axis and a carriage across it, so the magnet can reach any square.', focus: ['motion'], view: [0.45, 0.95, 0.8], hide: ['board', 'pieces'], explode: lifted, zoom: 0.9 },
      { title: 'Electromagnet', body: 'The carriage holds an electromagnet. Switched on, it picks up a piece through the board. Switched off, it lets go.', focus: ['electromagnet'], view: [0.8, 0.4, 0.75], hide: ['board', 'pieces'], explode: { ...lifted, electromagnet: [0, 1.1, 0] }, zoom: 1.7 },
      { title: 'Arduino Uno', body: 'An Arduino Uno runs the C++ firmware that drives the carriage and switches the magnet.', focus: ['controller'], view: [0.55, 0.9, 0.55], hide: ['board', 'pieces'], explode: { ...lifted, controller: [0, 2.9, 0] }, zoom: 1.5 },
      { title: 'Say the move', body: 'Speak a move out loud. Speech recognition turns it into text, the text becomes two squares, and the magnet drags the piece from one to the other.', focus: [], view: [-0.6, 1.1, 0.8], explode: { board: [0, 3, 0], pieces: [0, 3, 0] }, animate: 'voice', zoom: 1.08 },
    ],
  },
  blimp: {
    model: 'procedural:blimp',
    poster: '/images/projects/blimp/model.webp',
    parts: ['envelope', 'hooks', 'frame', 'motors', 'board', 'camera'],
    note: 'Frame rebuilt from the CAD dimensions. Balloon, propellers and electronics are illustrative.',
    steps: [
      { title: 'A blimp that flies itself', body: 'A mylar balloon does the lifting, so the frame underneath only has to steer. Scroll to take it apart.', focus: [], view: [0.75, 0.12, 1], zoom: 1 },
      { title: 'Hung on four hooks', body: 'Each top corner of the frame has a small eyelet. A hook goes through each hole and holds the frame to the balloon.', focus: ['hooks', 'frame'], frame: ['frame'], view: [0.7, 0.42, 0.9], zoom: 0.92 },
      { title: 'An ultralight frame', body: 'The body is 42 by 77 mm, and most of it is open space. Thin rails do the work, and two flat arms carry the motors.', focus: ['frame'], view: [-0.6, 0.75, 0.9], hide: ['envelope', 'hooks'], explode: aloft, zoom: 1 },
      { title: 'Four small motors', body: 'The pair at the tips pushes forward, and running one faster than the other turns the blimp. The upright pair handles height.', focus: ['motors'], view: [0.45, 0.5, 1], hide: ['envelope', 'hooks'], explode: { ...aloft, motors: [0, 0.8, 0] }, animate: 'motors', zoom: 0.95 },
      { title: 'Custom PCB', body: 'I designed the board that supplies power and drives the motors. The electronics sit on four posts in the middle of the frame.', focus: ['board'], view: [0.7, 0.85, 0.6], hide: ['envelope', 'hooks'], explode: { ...aloft, board: [0, 4.2, 0] }, zoom: 1.35 },
      { title: 'PiCam', body: 'The camera sits on the nose, tilted 30 degrees down so it sees what is ahead and below.', focus: ['camera'], view: [0.55, -0.1, 1], hide: ['envelope', 'hooks'], explode: { ...aloft, camera: [0, -0.4, 1.4] }, zoom: 1.7 },
      { title: 'See it, follow it', body: 'The camera picks out AprilTags, hands and faces. The blimp turns until the target is in the middle of the picture.', focus: [], frame: ['camera'], view: [-0.62, 0.24, 1], animate: 'vision', zoom: 8 },
    ],
  },
  quadruped: {
    model: 'procedural:quadruped',
    poster: '/images/projects/quadruped/model.webp',
    parts: ['deck', 'pods', 'body', 'electronics', 'motors', 'linkage', 'legs'],
    note: 'Body rebuilt from the CAD dimensions. Leg sizes are close estimates, and electronics are illustrative.',
    steps: [
      { title: 'Four legs, two at a time', body: 'A walking robot that moves in a trot, with opposite corners stepping together. Scroll to take it apart.', focus: [], view: [1, 0.3, 0.62], zoom: 0.95 },
      { title: 'The body', body: 'The base is 317.5 mm long, with a motor bay at each corner. The plate on top has a grid of holes, so parts can be bolted on.', focus: ['body', 'pods', 'deck'], view: [-0.75, 0.75, 1], hide: ['linkage', 'legs'], explode: { deck: [0, 1.1, 0] }, zoom: 1.05 },
      { title: 'Battery and electronics', body: 'The battery sits in the centre, between two side pods. Behind it are mounts spaced for a Raspberry Pi.', focus: ['electronics'], view: [0.7, 1, -0.75], hide: ['deck', 'motors', 'linkage', 'legs'], explode: { deck: [0, 4, 0], electronics: [0, 2.8, 0] }, zoom: 1.05 },
      { title: 'Two motors per leg', body: 'All eight motors stay up in the body. That keeps the legs light, so they can swing quickly.', focus: ['motors'], view: [0.8, 0.8, 0.8], explode: { deck: [0, 1.1, 0] }, zoom: 0.85 },
      { title: 'Rods move the shins', body: 'One motor swings the thigh. The other turns a disc through a short rod, and a longer rod carries that motion down past the knee to the shin.', focus: ['linkage', 'legs'], view: [1, 0.16, 0.3], animate: 'linkage', zoom: 0.84 },
      { title: 'Trot gait', body: 'Front left steps with rear right, then front right with rear left. One pair is always on the ground while the other swings forward.', focus: [], view: [1, 0.24, 0.66], animate: 'trot', zoom: 0.95 },
    ],
  },
};
