#!/usr/bin/env node
// Every check a pull request runs is required on main (A1723, Ryan, 29 Nov 2026). A job that
// `pick` turns off for a change it can't affect reports as skipped, which counts as passing
// (A1095, A1181), so requiring a check costs a pull request nothing it doesn't touch. And a check
// that isn't required lets auto-merge merge with it failing, as #294 did with Site's.
//
// This compares the workflows with ruleset "main: CI checks" and fails on:
// - a job that runs on pull requests whose check the ruleset doesn't require;
// - a check the ruleset requires that no job produces (a renamed job), which every pull request
//   would wait for forever;
// - a matrix job (its name changes with the matrix, so it can't be required by name) that no
//   required job `needs`, the way `E2E smoke` needs its shards.
//
// A job runs on pull requests when its workflow does and its `if:` doesn't limit it to other
// events: an `if:` that tests `github.event_name == '…'` and never names `pull_request` (and has
// no `github.event_name !=`) is for pushes or manual runs only.
//
// The ruleset is read from GitHub (`/rules/branches/main`, public for a public repository). Offline
// that read fails: a warning on a Mac, a failure in CI. Part of `task ci:lint`; in CI the Check
// job runs it in a step of its own, with the job's token, so the read isn't rate-limited, and
// `task check` there skips it.
//
//   node .github/scripts/required-checks.mjs
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseWorkflow } from './workflow-yaml.mjs';

const REPO = process.env.GITHUB_REPOSITORY ?? 'htxryan/penmoss';

/** @param {import('./workflow-yaml.mjs').Job} job */
function runsOnPullRequests(job) {
  const cond = job.if ?? '';
  if (/github\.event_name\s*!=/.test(cond)) return true;
  if (!/github\.event_name\s*==/.test(cond)) return true;
  return /['"]pull_request['"]/.test(cond);
}

/**
 * What's wrong between the workflows and the required checks.
 * @param {{ file: string, text: string }[]} workflows
 * @param {string[]} required the ruleset's required checks
 * @returns {string[]}
 */
export function problems(workflows, required) {
  const req = new Set(required);
  /** @type {string[]} */
  const found = [];
  /** @type {Set<string>} */
  const produced = new Set();
  for (const { file, text } of workflows) {
    const wf = parseWorkflow(text, file);
    if (!wf.triggers.includes('pull_request')) continue;
    const onPr = wf.jobs.filter(runsOnPullRequests);
    for (const job of onPr) {
      if (job.title.includes('${{')) {
        const parent = onPr.find((j) => j.needs.includes(job.name) && req.has(j.title));
        if (!parent) {
          found.push(
            `${file}: matrix job ${job.name} ("${job.title}") isn't needed by any required job: add one that needs it and passes only when it did, as E2E smoke does`,
          );
        }
        continue;
      }
      produced.add(job.title);
      if (!req.has(job.title)) {
        found.push(
          `${file}: "${job.title}" (${job.name}) runs on pull requests but ruleset "main: CI checks" doesn't require it: add it there (docs/ci.md §8)`,
        );
      }
    }
  }
  for (const name of required) {
    if (!produced.has(name)) {
      found.push(
        `ruleset "main: CI checks" requires "${name}", which no job on pull requests produces: every pull request would wait for it`,
      );
    }
  }
  return found;
}

/** The checks main's rules require, read from GitHub. */
async function requiredChecks() {
  const res = await fetch(`https://api.github.com/repos/${REPO}/rules/branches/main`, {
    headers: {
      accept: 'application/vnd.github+json',
      ...(process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}),
    },
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status} for main's rules`);
  /** @type {{ type: string, parameters?: { required_status_checks?: { context: string }[] } }[]} */
  const rules = /** @type {any} */ (await res.json());
  return rules
    .filter((r) => r.type === 'required_status_checks')
    .flatMap((r) => r.parameters?.required_status_checks ?? [])
    .map((c) => c.context);
}

async function main() {
  if (process.env.CI && !process.env.GITHUB_TOKEN) {
    console.log('required-checks: skipped here; CI runs it in its own step, with a token');
    return;
  }
  const dir = '.github/workflows';
  const workflows = readdirSync(dir)
    .filter((f) => /\.ya?ml$/.test(f))
    .map((f) => ({ file: join(dir, f), text: readFileSync(join(dir, f), 'utf8') }));
  let required;
  try {
    required = await requiredChecks();
  } catch (error) {
    const message = `required-checks: couldn't read main's rules (${String(error)})`;
    if (process.env.CI) {
      console.error(message);
      process.exit(1);
    }
    console.warn(`${message}; skipped offline`);
    return;
  }
  const found = problems(workflows, required);
  for (const p of found) console.error(p);
  if (found.length) process.exit(1);
  console.log(`required-checks: all ${required.length} checks that pull requests run are required`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  await main();
}
