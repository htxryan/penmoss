/**
 * Declarative schema for the Android plugin WebView bridge (`ToPlugin` and `FromPlugin`)
 * (PEN-414 / T12).
 */
import { BRIDGE_LIMITS, PLUGIN_VERSION } from './patterns';
import { f, type ProtocolSpec, type StructSpec } from './schema';

export const PLUGIN_STRUCTS: Readonly<Record<string, StructSpec>> = {
  PageAccessEntry: {
    name: 'PageAccessEntry',
    family: 'plugin',
    fields: [
      { name: 'id', type: f.str() },
      { name: 'label', type: f.str() },
      { name: 'host', type: f.bool() },
      { name: 'on', type: f.bool() },
    ],
  },
  BlockPlugin: {
    name: 'BlockPlugin',
    family: 'plugin',
    fields: [
      { name: 'pluginId', type: f.str({ pattern: 'PLUGIN_ID' }) },
      { name: 'files', type: f.bundleFiles(), presence: 'nullable' },
      { name: 'settings', type: f.pluginSettings(), presence: 'optional', ktDefault: 'emptyMap()' },
    ],
  },
  PluginPanel: {
    name: 'PluginPanel',
    family: 'plugin',
    fields: [
      { name: 'id', type: f.str() },
      { name: 'title', type: f.str() },
    ],
  },
};

export const TO_PLUGIN_PROTOCOL: ProtocolSpec = {
  version: PLUGIN_VERSION,
  structs: PLUGIN_STRUCTS,
  messages: [
    {
      type: 'plugin',
      ktClass: 'Plugin',
      family: 'plugin',
      hasNoteId: true,
      invariant: 'pluginKindMatchesPluginId',
      fields: [
        { name: 'kind', type: f.str({ pattern: 'KIND' }) },
        { name: 'pluginId', type: f.str({ pattern: 'PLUGIN_ID' }) },
        { name: 'files', type: f.bundleFiles(), presence: 'nullable' },
      ],
    },
    {
      type: 'frameReady',
      ktClass: 'FrameReady',
      family: 'plugin',
      fields: [{ name: 'id', type: f.str({ pattern: 'FRAME_ID' }) }],
    },
    {
      type: 'panel',
      ktClass: 'Panel',
      family: 'plugin',
      hasNoteId: true,
      fields: [{ name: 'panel', type: f.str({ pattern: 'PANEL_ID' }), presence: 'nullable' }],
    },
    {
      type: 'view',
      ktClass: 'View',
      family: 'plugin',
      hasNoteId: true,
      fields: [{ name: 'view', type: f.str({ pattern: 'VIEW' }) }],
    },
    {
      type: 'blockPlugins',
      ktClass: 'BlockPlugins',
      family: 'plugin',
      invariant: 'blockPluginsTotalBundleSize',
      fields: [
        { name: 'plugins', type: f.list(f.ref('BlockPlugin'), { maxLen: 50 }) },
        {
          name: 'timeZone',
          type: f.str({ maxLen: 64 }),
          presence: 'optional',
          ktDefault: 'null',
          tsOmitEmpty: true,
        },
      ],
    },
    {
      type: 'pageGrant',
      ktClass: 'PageGrant',
      family: 'plugin',
      hasNoteId: true,
      fields: [
        {
          name: 'grant',
          type: f.str({ maxLen: BRIDGE_LIMITS.MAX_GRANT_CHARS }),
          presence: 'nullable',
        },
      ],
    },
    {
      type: 'accessAnswer',
      ktClass: 'AccessAnswer',
      family: 'plugin',
      hasNoteId: true,
      fields: [{ name: 'allow', type: f.bool() }],
    },
    {
      type: 'pagePermissions',
      ktClass: 'PagePermissions',
      family: 'plugin',
      hasNoteId: true,
      fields: [],
    },
    {
      type: 'setPagePermissions',
      ktClass: 'SetPagePermissions',
      family: 'plugin',
      hasNoteId: true,
      fields: [{ name: 'on', type: f.list(f.str({ maxLen: 300 }), { maxLen: 40 }) }],
    },
    {
      type: 'dataReply',
      ktClass: 'DataReply',
      family: 'plugin',
      fields: [
        { name: 'id', type: f.long() },
        { name: 'result', type: f.str(), presence: 'nullable' },
        { name: 'error', type: f.str({ maxLen: 500 }), presence: 'nullable' },
      ],
    },
    {
      type: 'dataChanged',
      ktClass: 'DataChanged',
      ktObject: true,
      family: 'plugin',
      fields: [],
    },
    {
      type: 'pageData',
      ktClass: 'PageData',
      family: 'plugin',
      hasNoteId: true,
      fields: [{ name: 'watch', type: f.bool() }],
    },
    {
      type: 'deletePageDataKey',
      ktClass: 'DeletePageDataKey',
      family: 'plugin',
      hasNoteId: true,
      fields: [
        { name: 'key', type: f.str({ minLen: 1, maxLen: 200 }) },
        { name: 'shared', type: f.bool() },
      ],
    },
    {
      type: 'deletePageDataRecord',
      ktClass: 'DeletePageDataRecord',
      family: 'plugin',
      hasNoteId: true,
      fields: [
        { name: 'collection', type: f.str({ minLen: 1, maxLen: 64 }) },
        { name: 'id', type: f.str({ minLen: 1, maxLen: 64 }) },
      ],
    },
    {
      type: 'clearPageData',
      ktClass: 'ClearPageData',
      family: 'plugin',
      hasNoteId: true,
      fields: [],
    },
    {
      type: 'baseView',
      ktClass: 'BaseView',
      family: 'plugin',
      hasNoteId: true,
      fields: [
        { name: 'pluginId', type: f.str({ pattern: 'PLUGIN_ID' }) },
        { name: 'layout', type: f.str({ pattern: 'LAYOUT' }) },
        { name: 'files', type: f.bundleFiles(), presence: 'nullable' },
        { name: 'state', type: f.jsonObj({ hasLayoutState: true }) },
      ],
    },
    {
      type: 'baseViewState',
      ktClass: 'BaseViewState',
      family: 'plugin',
      hasNoteId: true,
      fields: [{ name: 'state', type: f.jsonObj({ hasLayoutState: true }) }],
    },
  ],
};

export const FROM_PLUGIN_PROTOCOL: ProtocolSpec = {
  version: PLUGIN_VERSION,
  structs: PLUGIN_STRUCTS,
  messages: [
    {
      type: 'frame',
      ktClass: 'Frame',
      family: 'plugin',
      fields: [
        { name: 'id', type: f.str({ pattern: 'FRAME_ID' }) },
        { name: 'csp', type: f.str() },
        { name: 'html', type: f.str() },
        { name: 'network', type: f.list(f.str({ pattern: 'HOST' }), { maxLen: 50 }) },
      ],
    },
    {
      type: 'ui',
      action: 'toast',
      ktClass: 'Toast',
      family: 'plugin',
      special: 'pluginUi',
      hasNoteId: true,
      overrideNoteId: true,
      fields: [
        { name: 'text', type: f.str({ maxLen: 200 }) },
        { name: 'tone', ktName: 'error', type: f.str({ oneOf: ['done', 'error'] }) },
      ],
    },
    {
      type: 'ui',
      action: 'openNote',
      ktClass: 'OpenNote',
      family: 'plugin',
      special: 'pluginUi',
      hasNoteId: true,
      overrideNoteId: true,
      fields: [{ name: 'id', type: f.str({ pattern: 'NOTE_ID' }) }],
    },
    {
      type: 'ui',
      action: 'openLink',
      ktClass: 'OpenLink',
      family: 'plugin',
      special: 'pluginUi',
      hasNoteId: true,
      overrideNoteId: true,
      fields: [
        { name: 'url', type: f.str({ maxLen: 4000, httpUrl: true }) },
        {
          name: 'pluginId',
          type: f.str({ pattern: 'PLUGIN_ID' }),
          presence: 'optional',
          ktDefault: 'null',
        },
      ],
    },
    {
      type: 'ui',
      action: 'compose',
      ktClass: 'Compose',
      family: 'plugin',
      special: 'pluginUi',
      hasNoteId: true,
      overrideNoteId: true,
      fields: [{ name: 'placed', type: f.bool(true), presence: 'optional', ktDefault: 'false' }],
    },
    {
      type: 'ui',
      action: 'reveal',
      ktClass: 'Reveal',
      family: 'plugin',
      special: 'pluginUi',
      hasNoteId: true,
      overrideNoteId: true,
      fields: [{ name: 'thread', type: f.str({ maxLen: 80 }) }],
    },
    {
      type: 'ui',
      action: 'chatSent',
      ktClass: 'ChatSent',
      family: 'plugin',
      special: 'pluginUi',
      hasNoteId: true,
      overrideNoteId: true,
      fields: [{ name: 'thread', type: f.str({ maxLen: 80 }) }],
    },
    {
      type: 'ui',
      action: 'openChat',
      ktClass: 'OpenChat',
      family: 'plugin',
      special: 'pluginUi',
      hasNoteId: true,
      overrideNoteId: true,
      fields: [{ name: 'draft', type: f.str({ maxLen: 4000 }) }],
    },
    {
      type: 'shown',
      ktClass: 'Shown',
      family: 'plugin',
      special: 'pluginShown',
      hasNoteId: true,
      fields: [
        { name: 'state', ktName: 'shown', type: f.str({ oneOf: ['shown', 'failed'] }) },
        { name: 'why', type: f.str({ maxLen: 500 }), presence: 'nullable' },
        { name: 'panels', type: f.list(f.ref('PluginPanel'), { maxLen: 20 }) },
      ],
    },
    {
      type: 'askAccess',
      ktClass: 'AskAccess',
      family: 'plugin',
      hasNoteId: true,
      fields: [
        { name: 'title', type: f.str() },
        { name: 'items', type: f.list(f.ref('PageAccessEntry'), { maxLen: 40 }) },
      ],
    },
    {
      type: 'pagePermissions',
      ktClass: 'PagePermissions',
      family: 'plugin',
      hasNoteId: true,
      fields: [{ name: 'items', type: f.list(f.ref('PageAccessEntry'), { maxLen: 40 }) }],
    },
    {
      type: 'savePageGrant',
      ktClass: 'SavePageGrant',
      family: 'plugin',
      hasNoteId: true,
      fields: [{ name: 'grant', type: f.str({ maxLen: BRIDGE_LIMITS.MAX_GRANT_CHARS }) }],
    },
    {
      type: 'data',
      ktClass: 'Data',
      family: 'plugin',
      fields: [
        { name: 'id', type: f.long() },
        { name: 'method', type: f.str({ pattern: 'DATA_METHOD' }) },
        { name: 'params', type: f.str({ maxLen: 2000 }) },
      ],
    },
    {
      type: 'pageData',
      ktClass: 'PageData',
      family: 'plugin',
      hasNoteId: true,
      fields: [
        { name: 'snapshot', type: f.str() },
        { name: 'bytes', type: f.int({ min: 0 }) },
      ],
    },
    {
      type: 'baseViewSettings',
      ktClass: 'BaseViewSettings',
      family: 'plugin',
      hasNoteId: true,
      fields: [{ name: 'settings', type: f.jsonObj({ maxKeys: 50 }) }],
    },
  ],
};
