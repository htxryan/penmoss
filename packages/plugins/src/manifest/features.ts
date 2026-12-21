import {
  isPluginFeature,
  PLUGIN_FEATURE_NAMES,
  type PluginFeature,
} from '@penmoss/core/plugin-features';
import type { Checker } from './checker';

export function parseFeatures(check: Checker, root: Record<string, unknown>): PluginFeature[] {
  const features: PluginFeature[] = [];
  check.array(root, 'features').forEach((value, i) => {
    if (!isPluginFeature(value)) {
      check.fail(`features[${i}]`, `must be one of ${PLUGIN_FEATURE_NAMES.join(', ')}`);
    } else if (!features.includes(value)) {
      features.push(value);
    }
  });
  return features;
}
