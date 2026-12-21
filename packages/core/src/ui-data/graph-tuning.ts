/**
 * The graph's display and force sliders (PEN-379; Ryan chose "add the sliders", 18 Dec 2026), as
 * Obsidian's graph has them. Each is a multiple of Penmoss's own layout and drawing (1), kept in
 * the notebook's graph view (`graph.view`) with its filters, so every Mac and phone shows the
 * graph alike. Android's sheet reads the same list (`SearchNavCore.kt`, generated).
 */
export interface GraphTuning {
  /** Higher: a label shows only further zoomed in (fewer labels); lower: more labels. */
  readonly textFade: number;
  readonly nodeSize: number;
  readonly linkThickness: number;
  /** The pull towards the middle. */
  readonly centreForce: number;
  /** How hard notes push each other apart. */
  readonly repelForce: number;
  /** How hard a link pulls its two notes together. */
  readonly linkForce: number;
  /** How long a link would rest. */
  readonly linkDistance: number;
}

type GraphTuningKey = keyof GraphTuning;

/** One slider: its words, its section of the panel, and its range. */
export interface GraphSlider {
  readonly key: GraphTuningKey;
  readonly label: string;
  /** Its usage analytics id (the catalogue's). */
  readonly event: string;
  readonly section: 'display' | 'forces';
  readonly min: number;
  readonly max: number;
  readonly step: number;
}

/** The sliders in the order they show: Display, then Forces. Each range holds 1, the default. */
export const GRAPH_SLIDERS: readonly GraphSlider[] = [
  {
    key: 'textFade',
    label: 'Text Fade Threshold',
    event: 'graph.tuning.text-fade',
    section: 'display',
    min: 0,
    max: 2,
    step: 0.1,
  },
  {
    key: 'nodeSize',
    label: 'Node Size',
    event: 'graph.tuning.node-size',
    section: 'display',
    min: 0.5,
    max: 2,
    step: 0.1,
  },
  {
    key: 'linkThickness',
    label: 'Link Thickness',
    event: 'graph.tuning.link-thickness',
    section: 'display',
    min: 0.25,
    max: 3,
    step: 0.25,
  },
  {
    key: 'centreForce',
    label: 'Centre Force',
    event: 'graph.tuning.centre-force',
    section: 'forces',
    min: 0,
    max: 3,
    step: 0.1,
  },
  {
    key: 'repelForce',
    label: 'Repel Force',
    event: 'graph.tuning.repel-force',
    section: 'forces',
    min: 0,
    max: 3,
    step: 0.1,
  },
  {
    key: 'linkForce',
    label: 'Link Force',
    event: 'graph.tuning.link-force',
    section: 'forces',
    min: 0,
    max: 2,
    step: 0.1,
  },
  {
    key: 'linkDistance',
    label: 'Link Distance',
    event: 'graph.tuning.link-distance',
    section: 'forces',
    min: 0.25,
    max: 3,
    step: 0.05,
  },
];

/** Penmoss's own layout and drawing. */
export const DEFAULT_GRAPH_TUNING: GraphTuning = {
  textFade: 1,
  nodeSize: 1,
  linkThickness: 1,
  centreForce: 1,
  repelForce: 1,
  linkForce: 1,
  linkDistance: 1,
};

/** Kept sliders read back: each within its range, anything unreadable at its default. */
export function graphTuningOf(stored: unknown): GraphTuning {
  const value =
    typeof stored === 'object' && stored !== null && !Array.isArray(stored)
      ? (stored as Record<string, unknown>)
      : {};
  const tuning: Record<string, number> = { ...DEFAULT_GRAPH_TUNING };
  for (const slider of GRAPH_SLIDERS) {
    const raw = value[slider.key];
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      tuning[slider.key] = Math.min(slider.max, Math.max(slider.min, raw));
    }
  }
  return tuning as unknown as GraphTuning;
}

/** Whether every slider is at its default. */
export const isDefaultTuning = (tuning: GraphTuning): boolean =>
  GRAPH_SLIDERS.every((slider) => tuning[slider.key] === DEFAULT_GRAPH_TUNING[slider.key]);

/** How many more (or fewer) labels show than Penmoss's own, for the Text Fade Threshold. */
export const labelScale = (textFade: number): number => 4 ** (1 - textFade);
