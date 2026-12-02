// The parts of a workflow the checks read (runner-policy.mjs, android-emulator.test.mjs): its
// triggers, default permissions, and each job's name, runs-on, if:, needs and permissions
// (A1481; the name and needs for required-checks.mjs).
//
// Read with a YAML parser (T21 of PEN-219, A1749): the hand-written line reader before it knew
// only Prettier's two-space layout.
import { parse } from 'yaml';

/** The `if:` every self-hosted job carries in a workflow that runs on pull requests. */
export const FORK_GUARD =
  "github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository";

/**
 * GitHub's own runner images, of any size (labels ignore case). Any other runs-on, an expression
 * included, counts as self-hosted.
 */
export const GITHUB_HOSTED = /^(ubuntu|macos|windows)-[\w.-]+$/i;

/**
 * @typedef {{ name: string, title: string, runsOn: string, if: string | null, needs: string[], permissions: string | null }} Job
 *   `name` is the job's key; `title` its `name:` (the check's name on a pull request), or the key.
 * @typedef {{ file: string, triggers: string[], permissions: string | null, jobs: Job[] }} Workflow
 */

/**
 * Reads the parts of a workflow the checks depend on, with a YAML parser (T21 of PEN-219, A1749).
 * @param {string} text
 * @param {string} [file]
 * @returns {Workflow}
 */
export function parseWorkflow(text, file = '<workflow>') {
  const doc = /** @type {Record<string, unknown> | null} */ (parse(text)) ?? {};
  const on = doc['on'];
  const triggers =
    typeof on === 'string'
      ? [on]
      : Array.isArray(on)
        ? on.map(String)
        : on && typeof on === 'object'
          ? Object.keys(on)
          : [];
  const jobs = /** @type {Record<string, Record<string, unknown>>} */ (doc['jobs'] ?? {});
  return {
    file,
    triggers,
    permissions: flat(doc['permissions']),
    jobs: Object.entries(jobs).map(([name, job]) => ({
      name,
      title: typeof job['name'] === 'string' ? job['name'] : name,
      runsOn: flat(job['runs-on']) ?? '',
      if: flat(job['if']),
      needs: [job['needs'] ?? []].flat().map(String),
      permissions: flat(job['permissions']),
    })),
  };
}

/**
 * A value as one line: a list's items and a map's `key: value` pairs joined by spaces, as the
 * checks compare them; null when absent.
 * @param {unknown} value
 * @returns {string | null}
 */
function flat(value) {
  if (value === undefined || value === null) return null;
  if (Array.isArray(value)) return value.map((each) => flat(each) ?? '').join(' ');
  if (typeof value === 'object') {
    return Object.entries(value)
      .map(([key, each]) => `${key}: ${flat(each) ?? ''}`)
      .join(' ');
  }
  return String(value).replace(/\s+/g, ' ').trim();
}

/** @param {Job} job */
export function isSelfHosted(job) {
  const labels = job.runsOn.replace(/[[\]'"]/g, '').trim();
  if (labels === '') return false;
  if (labels.includes('self-hosted')) return true;
  // One GitHub-hosted label, e.g. `ubuntu-latest`. An expression may name the Mac runners.
  return !GITHUB_HOSTED.test(labels);
}
