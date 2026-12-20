/**
 * Pages' viewer entry (PEN-297 T6, PEN-334): loads its stylesheet and runs `startViewer()`
 * against the frame's `window.penmoss` handle.
 */
import { penmossFrame } from '@penmoss/core/plugin-api';
import { startViewer } from './start';
import './viewer.css';

await startViewer(penmossFrame(), document);
