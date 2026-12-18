import { GRAPH_VIEW_MAX_CHARS, isNotebookSetting } from '@penmoss/core/settings';
import { DEFAULT_GRAPH_SETTINGS } from '@penmoss/ui/graph/model';
import { describe, expect, it } from 'vitest';
import { graphViewOf, graphViewText } from '../../src/graph/settings';

// PEN-379, Ryan's "sync per notebook": the graph's Filter, toggles and colour groups are the
// notebook's own setting, `graph.view`, JSON text every device reads alike.
describe("the graph's view, the notebook's own", () => {
  it('is a notebook setting, so it syncs with the notebook', () => {
    expect(isNotebookSetting('graph.view')).toBe(true);
  });

  it('reads back what it keeps, and the default from nothing or anything unreadable', () => {
    const view = {
      ...DEFAULT_GRAPH_SETTINGS,
      query: 'path:Garden',
      unresolved: true,
      colourGroups: [{ query: 'tag:veg', colour: 2 }],
      // Ryan's "add the sliders" (S2): kept with the rest.
      tuning: { ...DEFAULT_GRAPH_SETTINGS.tuning, repelForce: 2.5, textFade: 0.5 },
    };
    expect(graphViewOf({ 'graph.view': graphViewText(view) })).toEqual(view);
    expect(graphViewOf({})).toEqual(DEFAULT_GRAPH_SETTINGS);
    expect(graphViewOf({ 'graph.view': '{not json' })).toEqual(DEFAULT_GRAPH_SETTINGS);
    expect(graphViewOf({ 'graph.view': { query: 'x' } })).toEqual(DEFAULT_GRAPH_SETTINGS);
  });

  it('keeps nothing for the default view, and stays within what a notebook takes', () => {
    expect(graphViewText(DEFAULT_GRAPH_SETTINGS)).toBeUndefined();
    const most = {
      ...DEFAULT_GRAPH_SETTINGS,
      query: 'q'.repeat(5000),
      tag: 't'.repeat(5000),
      colourGroups: Array.from({ length: 40 }, (_, colour) => ({
        query: 'w'.repeat(5000),
        colour,
      })),
    };
    const text = graphViewText(most);
    expect(typeof text).toBe('string');
    expect(text!.length).toBeLessThanOrEqual(GRAPH_VIEW_MAX_CHARS);
  });
});
