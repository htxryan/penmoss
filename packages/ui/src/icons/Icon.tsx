/**
 * The app's icon set (T36, A180): the clickable prototype's own line icons
 * (prototype/index.html's `ICONS`, in git history), on a 24-unit grid with a 1.5 stroke in
 * the current colour. Icons are always decorative here: the button or link
 * around one carries its name (`aria-label`, or visible text beside it).
 *
 * The path data lives once in `@penmoss/core/icon-paths` so the web, editor, and Android
 * share the same geometry.
 */
import type { CSSProperties } from 'react';
import {
  ICON_NAMES,
  UI_ICON_SHAPES,
  type IconName,
  type IconShape,
} from '@penmoss/core/icon-paths';

export { ICON_NAMES, type IconName };

/** One icon, sized in CSS pixels (16 by default; `sm` 14, `lg` 20 through CSS). */
export function Icon({
  name,
  size = 16,
  className,
  style,
}: {
  readonly name: IconName;
  readonly size?: number;
  readonly className?: string;
  /** Inline style, for an icon whose look no container may change (a notebook's badge). */
  readonly style?: CSSProperties;
}) {
  const shapes: readonly IconShape[] = UI_ICON_SHAPES[name];
  return (
    <svg
      className={className ? `i ${className}` : 'i'}
      style={style}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      data-icon={name}
    >
      {shapes.map((shape, index) => (
        <path
          key={index}
          d={shape.d}
          fill={shape.filled ? 'currentColor' : undefined}
          stroke={shape.filled ? 'none' : undefined}
          strokeWidth={shape.strokeWidth}
        />
      ))}
    </svg>
  );
}

/** The logo files (scripts/brand-assets.mjs): small, so the build inlines them. */
const BRAND_MARK_LIGHT = new URL('./brand-mark-light.svg', import.meta.url).href;
const BRAND_MARK_DARK = new URL('./brand-mark-dark.svg', import.meta.url).href;

/**
 * The Penmoss mark, Moss Pen (A402, docs/brand.md): the logo tile's small cut. Its
 * colours are the brand's, not the theme's, so it is drawn from the logo files, which
 * hold them; the stylesheet shows the light or the dark one with the page's mode.
 */
export function BrandMark({ size = 20 }: { readonly size?: number }) {
  return (
    <span className="brand-mark" aria-hidden="true">
      <img className="brand-mark-light" src={BRAND_MARK_LIGHT} alt="" width={size} height={size} />
      <img className="brand-mark-dark" src={BRAND_MARK_DARK} alt="" width={size} height={size} />
    </span>
  );
}
