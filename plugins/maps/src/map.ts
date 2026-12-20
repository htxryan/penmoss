/**
 * The Map layout entry (PEN-376): configures MapLibre's inline blob worker and stylesheets, then
 * starts `startMap()` against the frame's `window.penmoss` handle.
 */
import { penmossFrame } from '@penmoss/core/plugin-api';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerCode from 'maplibre-gl/dist/maplibre-gl-worker.mjs?raw';
import './map.css';
import { startMap } from './start';

/**
 * MapLibre's worker, from a blob of its code: the frame's origin is opaque and its CSP allows
 * workers only from blob: URLs, where Chrome starts a classic worker but not a module one. The
 * code is self-contained but for its closing export, which a classic worker can't have; the
 * `#.cjs` tells MapLibre the URL is a classic worker's.
 */
const worker = URL.createObjectURL(
  new Blob([workerCode.replace(/export\s*\{[^}]*\};?\s*(\/\/#[^\n]*)?\s*$/, '')], {
    type: 'text/javascript',
  }),
);
maplibregl.setWorkerUrl(`${worker}#worker.cjs`);

void startMap(penmossFrame(), document);
