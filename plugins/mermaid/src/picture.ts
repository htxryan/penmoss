/**
 * Mermaid's picture as the app shows it (PEN-391): an image, which takes its size from the SVG
 * itself. Mermaid writes `width="100%"` and a `max-width` style, which an image can't use, so its
 * natural size comes from the viewBox instead.
 */
export function sizedSvg(svg: string): string {
  const open = /<svg\b[^>]*>/i.exec(svg);
  if (!open) return svg;
  const tag = open[0];
  const box = /viewBox\s*=\s*"\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*"/i.exec(tag);
  if (!box) return svg;
  const [width, height] = [Math.ceil(Number(box[1])), Math.ceil(Number(box[2]))];
  const sized = tag
    .replace(/\s(?:width|height)\s*=\s*"[^"]*"/gi, '')
    .replace(/\sstyle\s*=\s*"[^"]*"/i, '')
    .replace(/^<svg\b/i, `<svg width="${width}" height="${height}"`);
  return svg.replace(tag, sized);
}

/** The theme the app draws in, by token name, as the app sends it. */
export interface Colours {
  readonly bg: string;
  readonly fg: string;
  readonly muted: string;
  readonly accent: string;
  readonly border: string;
  readonly raised: string;
  readonly sidebar: string;
  readonly note: string;
  readonly font: string;
}

/** Mermaid's `base` theme variables from the app's theme (T28's mapping, unchanged). */
export function themeVariables(c: Colours, dark: boolean): Record<string, string | boolean> {
  return {
    darkMode: dark,
    background: c.bg,
    fontFamily: c.font || 'system-ui, sans-serif',
    primaryColor: c.raised,
    primaryTextColor: c.fg,
    primaryBorderColor: c.accent,
    secondaryColor: c.sidebar,
    secondaryTextColor: c.fg,
    secondaryBorderColor: c.border,
    tertiaryColor: c.bg,
    tertiaryTextColor: c.fg,
    tertiaryBorderColor: c.border,
    mainBkg: c.raised,
    nodeBorder: c.accent,
    nodeTextColor: c.fg,
    textColor: c.fg,
    titleColor: c.fg,
    lineColor: c.muted,
    edgeLabelBackground: c.bg,
    clusterBkg: c.sidebar,
    clusterBorder: c.border,
    actorBkg: c.raised,
    actorBorder: c.accent,
    actorTextColor: c.fg,
    actorLineColor: c.muted,
    signalColor: c.fg,
    signalTextColor: c.fg,
    labelBoxBkgColor: c.raised,
    labelBoxBorderColor: c.accent,
    labelTextColor: c.fg,
    loopTextColor: c.fg,
    noteBkgColor: c.note,
    noteTextColor: c.fg,
    noteBorderColor: c.border,
    activationBkgColor: c.sidebar,
    activationBorderColor: c.accent,
    sequenceNumberColor: c.bg,
  };
}
