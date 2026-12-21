/**
 * Declarative schema for the Android graph WebView bridge (`ToGraph` and `FromGraph`)
 * (PEN-414 / T12).
 */
import { BRIDGE_LIMITS, GRAPH_VERSION, THEME_VARIANTS } from './patterns';
import { f, type ProtocolSpec, type StructSpec } from './schema';

export const GRAPH_DEPTHS = [1, 2, 3] as const;

export const GRAPH_STRUCTS: Readonly<Record<string, StructSpec>> = {
  GraphAttachment: {
    name: 'GraphAttachment',
    family: 'graph',
    fields: [
      {
        name: 'path',
        type: f.str({ prefix: 'attachments/', maxLen: BRIDGE_LIMITS.MAX_GRAPH_TEXT }),
      },
      {
        name: 'name',
        type: f.str({
          maxLen: BRIDGE_LIMITS.MAX_GRAPH_TEXT,
          encodeTruncate: BRIDGE_LIMITS.MAX_GRAPH_TEXT,
        }),
      },
    ],
  },
  GraphNote: {
    name: 'GraphNote',
    family: 'graph',
    fields: [
      { name: 'id', type: f.str({ pattern: 'NOTE_ID' }) },
      {
        name: 'title',
        type: f.str({
          maxLen: BRIDGE_LIMITS.MAX_GRAPH_TEXT,
          encodeTruncate: BRIDGE_LIMITS.MAX_GRAPH_TEXT,
        }),
      },
      { name: 'group', type: f.str({ pattern: 'NOTE_ID' }), presence: 'nullable' },
      {
        name: 'links',
        type: f.list(f.str({ pattern: 'NOTE_ID' }), {
          maxLen: BRIDGE_LIMITS.MAX_GRAPH_NOTE_LINKS,
          encodeTruncate: BRIDGE_LIMITS.MAX_GRAPH_NOTE_LINKS,
        }),
      },
      {
        name: 'unresolved',
        type: f.list(
          f.str({
            maxLen: BRIDGE_LIMITS.MAX_GRAPH_TEXT,
            encodeTruncate: BRIDGE_LIMITS.MAX_GRAPH_TEXT,
          }),
          {
            maxLen: BRIDGE_LIMITS.MAX_GRAPH_NOTE_EXTRAS,
            encodeTruncate: BRIDGE_LIMITS.MAX_GRAPH_NOTE_EXTRAS,
          },
        ),
        presence: 'optional',
        ktDefault: 'emptyList()',
        tsOmitEmpty: true,
      },
      {
        name: 'attachments',
        type: f.list(f.ref('GraphAttachment'), {
          maxLen: BRIDGE_LIMITS.MAX_GRAPH_NOTE_EXTRAS,
          encodeTruncate: BRIDGE_LIMITS.MAX_GRAPH_NOTE_EXTRAS,
        }),
        presence: 'optional',
        ktDefault: 'emptyList()',
        tsOmitEmpty: true,
      },
    ],
  },
  GraphGroup: {
    name: 'GraphGroup',
    family: 'graph',
    fields: [
      { name: 'id', type: f.str({ pattern: 'NOTE_ID' }), presence: 'nullable' },
      {
        name: 'name',
        type: f.str({
          maxLen: BRIDGE_LIMITS.MAX_GRAPH_TEXT,
          encodeTruncate: BRIDGE_LIMITS.MAX_GRAPH_TEXT,
        }),
      },
    ],
  },
  GraphColour: {
    name: 'GraphColour',
    family: 'graph',
    fields: [
      { name: 'colour', type: f.int({ min: 0, max: BRIDGE_LIMITS.GRAPH_COLOURS - 1 }) },
      {
        name: 'ids',
        type: f.list(f.str({ pattern: 'NOTE_ID' }), { maxLen: BRIDGE_LIMITS.MAX_GRAPH_NOTES }),
      },
    ],
  },
  GraphViewFilters: {
    name: 'GraphViewFilters',
    family: 'graph',
    fields: [
      {
        name: 'ids',
        type: f.list(f.str({ pattern: 'NOTE_ID' }), { maxLen: BRIDGE_LIMITS.MAX_GRAPH_NOTES }),
        presence: 'nullable',
      },
      { name: 'unresolved', type: f.bool() },
      { name: 'attachments', type: f.bool() },
      {
        name: 'colourGroups',
        type: f.list(f.ref('GraphColour'), {
          maxLen: BRIDGE_LIMITS.MAX_COLOUR_GROUPS,
          encodeTruncate: BRIDGE_LIMITS.MAX_COLOUR_GROUPS,
        }),
      },
      {
        name: 'tuning',
        type: f.map(f.double(), { tsTransform: 'graphTuning' }),
        presence: 'optional',
        ktDefault: 'emptyMap()',
      },
    ],
  },
  GraphScope: {
    name: 'GraphScope',
    structKind: 'graphScope',
    family: 'graph',
    fields: [
      { name: 'noteId', type: f.str({ pattern: 'NOTE_ID' }) },
      { name: 'depth', type: f.int({ oneOf: GRAPH_DEPTHS }) },
    ],
  },
};

export const TO_GRAPH_PROTOCOL: ProtocolSpec = {
  version: GRAPH_VERSION,
  structs: GRAPH_STRUCTS,
  messages: [
    {
      type: 'graph',
      ktClass: 'Graph',
      family: 'graph',
      fields: [
        {
          name: 'notes',
          type: f.list(f.ref('GraphNote'), { maxLen: BRIDGE_LIMITS.MAX_GRAPH_NOTES }),
        },
        {
          name: 'groups',
          type: f.list(f.ref('GraphGroup'), { maxLen: BRIDGE_LIMITS.MAX_GRAPH_NOTES }),
        },
      ],
    },
    {
      type: 'scope',
      ktClass: 'Scope',
      family: 'graph',
      fields: [{ name: 'scope', type: f.ref('GraphScope') }],
    },
    {
      type: 'focus',
      ktClass: 'Focus',
      family: 'graph',
      fields: [{ name: 'noteId', type: f.str({ pattern: 'NOTE_ID' }) }],
    },
    {
      type: 'view',
      ktClass: 'View',
      family: 'graph',
      fields: [{ name: 'view', type: f.ref('GraphViewFilters') }],
    },
    {
      type: 'theme',
      ktClass: 'Theme',
      family: 'graph',
      fields: [
        { name: 'theme', type: f.jsonObj() },
        { name: 'variant', type: f.str({ oneOf: THEME_VARIANTS }) },
      ],
    },
  ],
};

export const FROM_GRAPH_PROTOCOL: ProtocolSpec = {
  version: GRAPH_VERSION,
  structs: GRAPH_STRUCTS,
  messages: [
    { type: 'ready', ktClass: 'Ready', ktObject: true, family: 'graph', fields: [] },
    {
      type: 'shown',
      ktClass: 'Shown',
      family: 'graph',
      fields: [
        { name: 'notes', type: f.int({ min: 0 }) },
        { name: 'links', type: f.int({ min: 0 }) },
      ],
    },
    {
      type: 'open',
      ktClass: 'Open',
      family: 'graph',
      fields: [{ name: 'noteId', type: f.str({ pattern: 'NOTE_ID' }) }],
    },
  ],
};
