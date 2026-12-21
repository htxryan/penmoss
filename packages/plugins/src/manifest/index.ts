/**
 * A plugin's manifest, `penmoss-plugin.json` (PEN-296 T2, P1): what the plugin adds (kinds of
 * items, commands, side-panel tabs, agent tools, blocks, base layouts) and what it may reach.
 * `parseManifest` checks one and names the field of each problem, so an author (or an agent) can
 * fix it.
 *
 * Everything a person reads (names, titles) is Title Case, as the app's own words are. A plugin
 * can't restyle the app (D14): a kind's icon is one of the app's icons, by name.
 */
import { FEATURE_PLUGIN_PREFIX } from '@penmoss/core/plugin-features';
import { PLUGIN_ID } from '@penmoss/model/item';
import { validNetworkHost } from '@penmoss/plugin-runner/hosts';
import { parseActions } from './actions';
import { parseBaseViews } from './base-views';
import { parseBlocks } from './blocks';
import { Checker, HOST, VERSION } from './checker';
import { parseCodeBlocks } from './code-blocks';
import { parseCommands } from './commands';
import { parseDecorations } from './decorations';
import { parseFeatures } from './features';
import { parseKinds } from './kinds';
import { parseNoteFields } from './note-fields';
import { parsePanels } from './panels';
import { parseSettings } from './settings';
import { parseSuggesters } from './suggesters';
import { parseTemplates } from './templates';
import { parseTools, resolveToolTargets } from './tools';
import {
  API_VERSION,
  PERMISSIONS,
  type ManifestProblem,
  type ManifestResult,
  type Permission,
} from './types';

export {
  API_VERSION,
  KIND_ICONS,
  MANIFEST_FILE,
  type ActionManifest,
  type BaseViewManifest,
  type BaseViewOption,
  type BlockManifest,
  type BlockPicture,
  type CodeBlockManifest,
  type CommandManifest,
  type DecorationTarget,
  type KindIcon,
  type KindManifest,
  type KindView,
  type Manifest,
  type ManifestProblem,
  type ManifestResult,
  type NoteFieldManifest,
  type PanelManifest,
  type Permission,
  type SettingManifest,
  type SuggesterManifest,
  type ToolInput,
  type ToolManifest,
} from './types';

const API2_FIELDS = [
  'service',
  'suggesters',
  'actions',
  'settings',
  'decorations',
  'templates',
  'codeBlocks',
  'noteFields',
  'features',
] as const;

/** Checks a parsed `penmoss-plugin.json`. */
export function parseManifest(json: unknown): ManifestResult {
  const check = new Checker();
  const root = check.object(json, '(manifest)');
  if (!root) return { ok: false, problems: check.problems };

  const id = check.string(root, 'id', '', {
    max: 64,
    pattern: PLUGIN_ID,
    patternText: 'must be lower case, such as com.example.timeline',
  });
  const name = check.title(root, 'name', '');
  const version = check.string(root, 'version', '', {
    max: 40,
    pattern: VERSION,
    patternText: 'must be a version such as 1.0.0',
  });
  const api = root['api'];
  if (typeof api !== 'number' || !Number.isInteger(api) || api < 1) {
    check.fail('api', `must be the plugin API version, 1 to ${API_VERSION}`);
  } else if (api > API_VERSION) {
    check.fail('api', `needs plugin API ${api}; this Penmoss has ${API_VERSION}: update Penmoss`);
  }
  const description = check.string(root, 'description', '', { max: 300 });
  const author = check.string(root, 'author', '', { max: 80 });
  const homepage = check.string(root, 'homepage', '', {
    optional: true,
    pattern: /^https:\/\/\S+$/,
    patternText: 'must be an https:// address',
  });

  const kinds = parseKinds(check, root);
  const kindIds = new Set(kinds.map((k) => k.id));
  const commands = parseCommands(check, root, kindIds);
  const panels = parsePanels(check, root, kindIds);
  const rawTools = parseTools(check, root);
  const blocks = parseBlocks(check, root, id);
  const baseViews = parseBaseViews(check, root);
  const tools = resolveToolTargets(check, rawTools, kinds, blocks);
  check.unique(
    blocks.map((b) => b.id),
    'blocks',
  );

  // API 2 fields (`used` names each one given, so an API 1 manifest can be told).
  const api2Used = API2_FIELDS.filter((key) => root[key] !== undefined);
  const service =
    root['service'] === undefined ? undefined : check.file(root, 'service', '(manifest)');
  if (service && !/\.html?$/i.test(service)) check.fail('service', 'must be an .html file');
  const suggesters = parseSuggesters(check, root);
  const actions = parseActions(check, root);
  const settings = parseSettings(check, root);
  const decorations = parseDecorations(check, root);
  const templates = parseTemplates(check, root);
  const codeBlocks = parseCodeBlocks(check, root, id);
  const noteFields = parseNoteFields(check, root);
  const features = parseFeatures(check, root);
  if (
    (suggesters.length > 0 ||
      actions.length > 0 ||
      templates ||
      codeBlocks.length > 0 ||
      noteFields.length > 0) &&
    !service
  ) {
    check.fail(
      'service',
      'is needed for suggesters, actions, templates, code blocks and note fields: the file that answers them',
    );
  }
  if (api2Used.length > 0 && api === 1) {
    for (const field of api2Used) check.fail(field, 'needs "api": 2');
  }

  const permissions: Permission[] = [];
  check.array(root, 'permissions').forEach((value, i) => {
    if (!(PERMISSIONS as readonly unknown[]).includes(value)) {
      check.fail(`permissions[${i}]`, `must be one of ${PERMISSIONS.join(', ')}`);
    } else if (!permissions.includes(value as Permission)) {
      permissions.push(value as Permission);
    }
  });

  const network: string[] = [];
  check.array(root, 'network').forEach((value, i) => {
    if (typeof value !== 'string' || !HOST.test(value) || !validNetworkHost(value)) {
      check.fail(`network[${i}]`, 'must be a host name such as api.example.com');
    } else if (!network.includes(value)) {
      network.push(value);
    }
  });

  if (baseViews.length > 0 && !permissions.includes('bases')) {
    check.fail('permissions', 'must include bases: a base layout is given the view’s rows');
  }
  if (
    kinds.length +
      commands.length +
      panels.length +
      tools.length +
      blocks.length +
      suggesters.length +
      actions.length +
      (decorations ? 1 : 0) +
      (templates ? 1 : 0) +
      codeBlocks.length +
      noteFields.length +
      features.length +
      baseViews.length ===
      0 &&
    check.problems.length === 0
  ) {
    check.fail(
      '(manifest)',
      'adds nothing: give it kinds, commands, panels, tools, blocks, suggesters, actions, decorations, templates, code blocks, note fields or base layouts',
    );
  }
  if (features.length > 0 && id && !id.startsWith(FEATURE_PLUGIN_PREFIX)) {
    check.fail('features', 'is for Penmoss’s own plugins: it turns on the app’s own code');
  }
  if (check.problems.length > 0 || !id || !name || !version || !description || !author) {
    return { ok: false, problems: check.problems };
  }
  return {
    ok: true,
    manifest: {
      id,
      name,
      version,
      api: api as number,
      description,
      author,
      ...(homepage ? { homepage } : {}),
      kinds,
      commands,
      panels,
      tools,
      blocks,
      ...(service ? { service } : {}),
      suggesters,
      actions,
      settings,
      ...(decorations ? { decorations } : {}),
      ...(templates ? { templates } : {}),
      baseViews,
      codeBlocks,
      noteFields,
      features,
      permissions,
      network,
    },
  };
}

/** A manifest's problems as one message, one per line. */
export function describeProblems(problems: readonly ManifestProblem[]): string {
  return problems.map((p) => `${p.field}: ${p.message}`).join('\n');
}
