/**
 * A plugin's base layout (PEN-376): its frame draws one view of a base from the rows the query
 * engine worked out, and follows them as notes change. It reads nothing else of the notebook: it
 * is given the view's rows (`baseView.get`, then `baseView.changed` on every change), may open one
 * of those notes, and may write its own view's settings, only the keys its manifest's options
 * declare (a Map's centre and zoom). Every platform's host runs this same code.
 */
import { FrameError, type Handler, type StartedFrame } from '@penmoss/plugin-runner/host';
import type { JsonValue, LayoutRow, LayoutState } from '@penmoss/core/bases';
import type { BaseViewManifest } from '../manifest';
import { uiHandlers, type UiActions } from './item-api';

/** A JSON value as a view's settings hold it. */
type Json = JsonValue;

/** What the frame draws: the base, the view and its settings, and the view's rows. */
export type BaseViewState = LayoutState;
export type BaseViewRow = LayoutRow;

/** What the app does for a base layout's frame. */
export interface BaseViewActions {
  /** Opens one of the view's notes: here, or in a new tab. */
  readonly openNote: (id: string, where: 'here' | 'tab') => void;
  /** Writes the view's settings (null removes a key); only keys its options declare. */
  readonly setSettings: (settings: Readonly<Record<string, Json>>) => void;
}

/** The most a settings call may carry, as JSON. */
const MAX_SETTINGS_JSON = 4_000;

/** The base layout's calls, and the event that brings new rows. */
export function baseViewApi(options: {
  readonly manifest: BaseViewManifest;
  readonly state: () => BaseViewState;
  readonly actions: BaseViewActions;
  readonly ui: UiActions;
}): {
  readonly handlers: Record<string, Handler>;
  readonly started: (frame: StartedFrame) => void;
  /** The rows or the view changed: the frame gets them again. */
  readonly changed: () => void;
} {
  const keys = new Set(options.manifest.options.map((option) => option.key));
  let frame: StartedFrame | null = null;
  const handlers: Record<string, Handler> = {
    ...uiHandlers(options.ui),
    'baseView.get': () => options.state(),
    'baseView.openNote': (params) => {
      const record = (params ?? {}) as Record<string, unknown>;
      const id = record['id'];
      if (typeof id !== 'string' || !options.state().rows.some((row) => row.id === id)) {
        throw new FrameError('not_found', 'That note isn’t in this view');
      }
      options.actions.openNote(id, record['where'] === 'tab' ? 'tab' : 'here');
      return null;
    },
    'baseView.setSettings': (params) => {
      const settings = (params as { settings?: unknown } | null)?.settings;
      if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
        throw new FrameError('bad_request', 'settings must be an object of keys and values');
      }
      if (options.state().readOnly) {
        throw new FrameError('not_allowed', 'This view’s settings can’t be changed here');
      }
      for (const key of Object.keys(settings)) {
        if (!keys.has(key)) {
          throw new FrameError('not_allowed', `${key} isn’t one of this layout’s options`);
        }
      }
      if (JSON.stringify(settings).length > MAX_SETTINGS_JSON) {
        throw new FrameError('bad_request', 'Those settings are too long');
      }
      options.actions.setSettings(settings as Record<string, Json>);
      return null;
    },
  };
  return {
    handlers,
    started: (started) => {
      frame = started;
    },
    changed: () => frame?.emit('baseView.changed', options.state()),
  };
}
