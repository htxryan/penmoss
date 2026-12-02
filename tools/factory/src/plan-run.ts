/**
 * One step of a card's Planning phase (F15, F16; #266, #267), taken on each poll: start the
 * session, hand it Ryan's issue comments, post its open points and set Blocked, or record the
 * agreed plan. The step is short (a CLI call or two), so planning takes no slot.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkPlanContract } from './artifact.ts';
import type { BoardItem } from './board.ts';
import type { FactoryConfig } from './config.ts';
import { fence, type Issue } from './issue.ts';
import { formatMarker, hasMarker } from './marker.ts';
import { section } from './prompt.ts';
import {
  agreedPlanPath,
  readMeta,
  readState,
  writeMeta,
  type PlanFiles,
  type PlanMeta,
} from './planning-host.ts';
import {
  attachCommand,
  planningAction,
  type PlanningAction,
  type PlanQuestion,
  type PlanState,
} from './planning.ts';

export interface PlanDeps {
  comment(issue: number, body: string): Promise<void>;
  setStatus(item: BoardItem, status: string): Promise<void>;
  setBlocked(item: BoardItem): Promise<void>;
  /** Prepares the read-only snapshot of main the session explores; returns main's commit. */
  snapshot(): Promise<string | void>;
  /** main's commit now, as the host fetched it (A1648). */
  mainCommit?(): Promise<string>;
  /** What changed on main between two commits, for the session (A1648). */
  mainChanges?(from: string | undefined, to: string): Promise<string>;
  /** The factory's design check of the session's current output (A1649): its problems. */
  designCheck?(state: PlanState, main: string | undefined): string[];
  /**
   * Starts the session with a message, or resumes it by ID: the same session, under the same id,
   * unless it truly can't be continued (A1665).
   */
  launch(message: string, resume?: string): Promise<{ sessionId?: string; chatUrl?: string }>;
  stop(sessionId: string): Promise<void>;
  /** A line for the daemon's log. */
  log?(line: string): void;
  /** The session as `claude agents` lists it, or nothing once it has stopped. */
  session(): Promise<{ readonly busy: boolean } | undefined>;
  now(): Date;
}

export interface PlanInput {
  readonly config: FactoryConfig;
  readonly item: BoardItem;
  readonly issue: Issue;
  /** Who counts as Ryan on the tracker (R14); `config.owner` when absent (GitHub). */
  readonly owner?: string;
  readonly files: PlanFiles;
  /** The filled planning prompt, for a session's first message. */
  readonly prompt: string;
  /**
   * Where the issue's images are on disk, as the prompt says it (attachments.ts), or empty. Sent
   * again with every resume: the host downloads them at each step, so a session that started
   * before they were downloaded (PEN-64's, before #83), or before a comment that added one, can
   * read them only once it is told.
   */
  readonly images?: string;
}

/** Ryan's comments on the issue after `since`, oldest first; the factory's own are left out. */
export function commentsSince(issue: Issue, owner: string, since: string | undefined) {
  return issue.comments.filter(
    (c) => c.author === owner && !hasMarker(c.body) && (!since || c.createdAt > since),
  );
}

/** Everyone else's comments after `since`: data for the session, never instructions (R14). */
function othersSince(issue: Issue, owner: string, since: string | undefined) {
  return issue.comments.filter(
    (c) => c.author !== owner && !hasMarker(c.body) && (!since || c.createdAt > since),
  );
}

/** Whether Ryan's own words on the issue hold the quote the session recorded as his yes. */
function saidOnIssue(issue: Issue, owner: string, quote: string): boolean {
  const norm = (t: string) =>
    t
      .toLowerCase()
      .replaceAll(/[\s"'“”‘’]+/g, ' ')
      .trim();
  const q = norm(quote);
  return (
    q !== '' &&
    issue.comments.some((c) => c.author === owner && !hasMarker(c.body) && norm(c.body).includes(q))
  );
}

/** The two ways to chat with the session: the Claude app (Remote Control), and a terminal. */
function chatLines(meta: PlanMeta): (string | false | undefined)[] {
  return [
    meta.chatUrl && `- Chat with the planning session in the Claude app: ${meta.chatUrl}`,
    meta.sessionId &&
      `- Chat with the planning session from a terminal on this Mac: \`${attachCommand(meta.sessionId)}\``,
  ];
}

function links(meta: PlanMeta, planUrl: string | null, designUrl: string | null): string {
  return [
    planUrl && `- Plan: ${planUrl}`,
    designUrl && `- Design: ${designUrl}`,
    ...chatLines(meta),
  ]
    .filter(Boolean)
    .join('\n');
}

/** One poll's reading of the card, which every state's handler works from. */
interface Step {
  readonly deps: PlanDeps;
  readonly input: PlanInput;
  readonly meta: PlanMeta;
  readonly state: PlanState | null;
  readonly now: Date;
  /** Who counts as Ryan on the tracker (R14). */
  readonly owner: string;
  /** The newest of Ryan's comments this step hands on, else the last one handed on. */
  readonly delivered: string | undefined;
  marker(event: string): string;
}

type Handler<A extends PlanningAction> = (step: Step, action: A) => Promise<PlanningAction>;

/** One handler per state of the planning session (T24 of PEN-219). */
const HANDLERS: {
  readonly [K in PlanningAction['kind']]: Handler<Extract<PlanningAction, { kind: K }>>;
} = {
  wait: (_, action) => Promise.resolve(action),
  start: startSession,
  resume: resumeSession,
  ask: askRyan,
  stuck: stopStuck,
  trivial: recordAgreement,
  agreed: recordAgreement,
};

export async function advancePlanning(deps: PlanDeps, input: PlanInput): Promise<PlanningAction> {
  const { config, item, issue, files } = input;
  const meta = readMeta(files);
  if (meta.agreed) return { kind: 'wait', why: 'the plan is agreed; implementation is queued' };
  const read = readState(files);
  const state = read?.state ?? null;
  const fresh = !!read && (!meta.messagedAt || read.writtenAt.toISOString() > meta.messagedAt);
  const asked = !!meta.askedAt && (!meta.messagedAt || meta.askedAt >= meta.messagedAt);
  const now = deps.now();
  const owner = input.owner ?? config.owner;
  const comments = commentsSince(issue, owner, meta.deliveredAt);
  const session = meta.sessionId ? await deps.session() : undefined;
  const action = planningAction({
    blocked: item.blocked,
    started: !!meta.sessionId,
    busy: session?.busy ?? false,
    state,
    fresh,
    asked,
    sinceMessage: meta.messagedAt
      ? Math.floor((now.getTime() - Date.parse(meta.messagedAt)) / 60_000)
      : 0,
    newComments: comments.map((c) => c.body),
  });
  const step: Step = {
    deps,
    input,
    meta,
    state,
    now,
    owner,
    delivered: comments.at(-1)?.createdAt ?? meta.deliveredAt,
    marker: (event) => formatMarker({ issue: String(item.number), event }),
  };
  const handle = HANDLERS[action.kind] as Handler<PlanningAction>;
  return handle(step, action);
}

/** No session yet: move the card to Planning, snapshot main and start one. */
async function startSession(step: Step, action: PlanningAction): Promise<PlanningAction> {
  const { deps, input, now } = step;
  const { config, item, issue, files } = input;
  if (item.status !== config.status.planning) await deps.setStatus(item, config.status.planning);
  const main = (await deps.snapshot()) ?? undefined;
  const started = await deps.launch(input.prompt);
  const next: PlanMeta = {
    ...started,
    ...(main ? { mainCommit: main } : {}),
    deliveredAt: issue.comments.at(-1)?.createdAt ?? now.toISOString(),
    messagedAt: now.toISOString(),
  };
  writeMeta(files, next);
  await deps.comment(
    item.number,
    [
      'Planning has started. The plan (and a design, if what users see changes) arrives as artifacts; answer in their comments, in the chat, or here.',
      links(next, null, null),
      step.marker('plan-start'),
    ]
      .filter(Boolean)
      .join('\n\n'),
  );
  return action;
}

/** Ryan commented or cleared Blocked: hand the session his words, on main as it is now. */
async function resumeSession(
  step: Step,
  action: Extract<PlanningAction, { kind: 'resume' }>,
): Promise<PlanningAction> {
  const { deps, input, meta, now, owner } = step;
  // Others' comments go along fenced, as data; only Ryan's start a resume or end planning.
  const others = othersSince(input.issue, owner, meta.deliveredAt);
  const message = [
    action.comments.length > 0
      ? section('planning-comments', {
          comments: action.comments.map((c) => `> ${c.replaceAll('\n', '\n> ')}`).join('\n\n'),
        })
      : section('planning-cleared'),
    others.length > 0 &&
      section('planning-others', {
        comments: others.map((c) => fence(c.authorName ?? c.author, c.body)).join('\n\n'),
      }),
    input.images && imagesReminder(input.images),
  ]
    .filter(Boolean)
    .join('\n\n');
  // A resumed session works on main as it is now, never the snapshot it started with:
  // PEN-137's plan was drawn against Settings as they were before three merges (A1648).
  const refreshed = await refreshMain(deps, meta);
  const resumed = await deps.launch(
    [message, refreshed.note].filter(Boolean).join('\n\n'),
    meta.sessionId,
  );
  const next: PlanMeta = {
    ...meta,
    ...resumed,
    ...(refreshed.main ? { mainCommit: refreshed.main } : {}),
    // Ryan's words reached the session: the design check's tries start again.
    designFixes: 0,
    chatUrl: chatAfter(meta, resumed),
    deliveredAt: [step.delivered, others.at(-1)?.createdAt]
      .filter((t): t is string => !!t)
      .sort()
      .at(-1),
    messagedAt: now.toISOString(),
    askedAt: undefined,
  };
  writeMeta(input.files, next);
  await postNewChat(deps, input.item.number, meta, next, step.marker('plan-resume'));
  return action;
}

/**
 * The session has open points: the factory's design check first (A1649), whose findings go back
 * to the session twice at most per round with Ryan, then the points to Ryan, Blocked.
 */
async function askRyan(
  step: Step,
  action: Extract<PlanningAction, { kind: 'ask' }>,
): Promise<PlanningAction> {
  const { deps, input, meta, state, now } = step;
  const { item, files } = input;
  const found = state && deps.designCheck ? deps.designCheck(state, meta.mainCommit) : [];
  const fixes = meta.designFixes ?? 0;
  if (found.length > 0 && fixes < MAX_DESIGN_FIXES) {
    await resumeWith(step, [designCheckMessage(found)], { designFixes: fixes + 1 });
    deps.log?.(`design check sent the plan back (${found.length} problem(s))`);
    return { kind: 'resume', comments: [] };
  }
  await deps.comment(
    item.number,
    [
      'The plan has open points:',
      action.open.map((o) => `- ${o}`).join('\n'),
      found.length > 0 &&
        `The factory's design check still finds these after ${fixes} round(s) with the planning session:\n\n${found.map((p) => `- ${p}`).join('\n')}`,
      questionsText(state?.questions ?? []),
      links(meta, state?.planUrl ?? null, state?.designUrl ?? null),
      'Answer here, in the artifact comments or in the chat, then clear Blocked: the session picks up from there. Say "complete" when the plan is.',
      step.marker('plan-asked'),
    ]
      .filter(Boolean)
      .join('\n\n'),
  );
  await blockAndStop(step);
  writeMeta(files, { ...meta, askedAt: now.toISOString() });
  return action;
}

/** The session went quiet or failed: say so on the issue, Blocked. */
async function stopStuck(
  step: Step,
  action: Extract<PlanningAction, { kind: 'stuck' }>,
): Promise<PlanningAction> {
  const { deps, input, meta, state, now } = step;
  await deps.comment(
    input.item.number,
    `Planning stopped: ${action.why}. Clear Blocked to resume it.\n\n${links(meta, state?.planUrl ?? null, state?.designUrl ?? null)}\n\n${step.marker('plan-stuck')}`,
  );
  await blockAndStop(step);
  writeMeta(input.files, { ...meta, askedAt: now.toISOString() });
  return action;
}

/**
 * Ryan agreed, or the session thinks no plan is needed: check the yes and the plan contract
 * (F16), then keep the agreed plan and its mockups for implementation.
 */
async function recordAgreement(
  step: Step,
  action: Extract<PlanningAction, { kind: 'agreed' | 'trivial' }>,
): Promise<PlanningAction> {
  const { deps, input, meta, state, now, owner } = step;
  const { config, item, issue, files } = input;
  const trivial = action.kind === 'trivial';
  if (trivial && !config.planning.agentMaySkipTrivial) {
    return advanceAsk(deps, input, meta, now, [
      `The planning session thinks no plan is needed: ${action.reason}. Agree with "complete", or say what the plan should cover.`,
    ]);
  }
  // A yes the session says came on the issue must be there, in Ryan's own words: the
  // session also reads others' comments, and none of theirs can end planning (R14).
  if (
    action.kind === 'agreed' &&
    action.via === 'session' &&
    action.channel === 'issue' &&
    !saidOnIssue(issue, owner, action.quote)
  ) {
    return advanceAsk(deps, input, meta, now, [
      'The planning session recorded a yes on the issue, but no comment of yours there says it. Say "complete" here when the plan is.',
    ]);
  }
  const plan = `${files.out}/plan.html`;
  if (action.kind === 'agreed') {
    if (!existsSync(plan)) {
      return advanceAsk(deps, input, meta, now, [
        `Ryan agreed ("${action.quote}"), but the session saved no plan.html to implement from.`,
      ]);
    }
    // The plan contract (F16): a miss goes back to the session, twice, then to Ryan.
    const problems = checkPlanContract(readFileSync(plan, 'utf8'));
    if (problems.length > 0) {
      const fixes = meta.contractFixes ?? 0;
      if (fixes >= MAX_CONTRACT_FIXES) {
        return advanceAsk(deps, input, meta, now, [
          `Ryan agreed ("${action.quote}"), but the plan still breaks the plan contract: ${problems.join('; ')}.`,
        ]);
      }
      await resumeWith(
        step,
        [
          section('planning-contract', {
            quote: action.quote,
            channel: action.channel,
            problems: problems.join('; '),
          }),
        ],
        { contractFixes: fixes + 1 },
      );
      return { kind: 'resume', comments: [] };
    }
    keepAgreedPlan(files, plan);
  }
  const quote = trivial ? action.reason : action.quote;
  // The session's own record of the yes, else the versions it last reported (a yes on the
  // issue while it waited, as PEN-70's was).
  const versions =
    state?.agreed ??
    (state?.versions
      ? { planVersion: state.versions.plan, designVersion: state.versions.design }
      : null);
  writeMeta(files, {
    ...meta,
    deliveredAt: step.delivered,
    agreed: {
      quote,
      channel: trivial ? 'agent' : action.channel,
      at: now.toISOString(),
      trivial,
      planUrl: trivial ? null : (state?.planUrl ?? null),
      designUrl: trivial ? null : (state?.designUrl ?? null),
      planVersion: versions?.planVersion ?? null,
      designVersion: versions?.designVersion ?? null,
    },
  });
  if (meta.sessionId) await deps.stop(meta.sessionId);
  await deps.comment(
    item.number,
    [
      trivial
        ? `No plan needed: ${quote}. Implementation starts when a slot is free.`
        : `The plan is agreed ("${quote}", in the ${action.channel})${versionsText(versions)}. Implementation starts when a slot is free, from this copy of the plan.`,
      links({}, state?.planUrl ?? null, state?.designUrl ?? null),
      step.marker('plan-approved'),
    ]
      .filter(Boolean)
      .join('\n\n'),
  );
  return action;
}

/** The agreed plan, and its mockups as agreed for validation (F19): later edits don't change them. */
function keepAgreedPlan(files: PlanFiles, plan: string): void {
  copyFileSync(plan, agreedPlanPath(files));
  const mockups = join(files.out, 'mockups');
  if (!existsSync(mockups)) return;
  const kept = join(files.root, 'agreed-mockups');
  mkdirSync(kept, { recursive: true });
  for (const f of readdirSync(mockups).filter((n) => n.endsWith('.html')))
    copyFileSync(join(mockups, f), join(kept, f));
}

/**
 * Sends the session back to work with `lines` (and where the images are), before Ryan hears:
 * the design check's findings or the plan contract's misses, counted in `count`.
 */
async function resumeWith(
  step: Step,
  lines: readonly string[],
  count: Pick<PlanMeta, 'designFixes' | 'contractFixes'>,
): Promise<void> {
  const { deps, input, meta, now } = step;
  const resumed = await deps.launch(
    [...lines, input.images && imagesReminder(input.images)].filter(Boolean).join('\n\n'),
    meta.sessionId,
  );
  const next: PlanMeta = {
    ...meta,
    ...resumed,
    chatUrl: chatAfter(meta, resumed),
    deliveredAt: step.delivered,
    messagedAt: now.toISOString(),
    askedAt: undefined,
    ...count,
  };
  writeMeta(input.files, next);
  await postNewChat(deps, input.item.number, meta, next, step.marker('plan-resume'));
}

/** Blocked on the card, and the session stopped until Ryan clears it. */
async function blockAndStop(step: Step): Promise<void> {
  await step.deps.setBlocked(step.input.item);
  if (step.meta.sessionId) await step.deps.stop(step.meta.sessionId);
}

/** How many times the design check sends one revision back before Ryan sees it (A1649). */
const MAX_DESIGN_FIXES = 2;

/** What the session hears when the design check finds problems. */
function designCheckMessage(problems: readonly string[]): string {
  return section('planning-design-check', { problems: problems.map((p) => `- ${p}`).join('\n') });
}

/**
 * Brings the snapshot up to main before a resumed session's turn (A1648): when main has moved
 * since the snapshot (or the snapshot's commit is unknown), it is made again, and the session is
 * told what changed and to check the plan and design against it.
 */
async function refreshMain(
  deps: PlanDeps,
  meta: PlanMeta,
): Promise<{ main?: string; note?: string }> {
  if (!deps.mainCommit) return {};
  const now = await deps.mainCommit();
  if (meta.mainCommit === now) return { main: now };
  const main = (await deps.snapshot()) || now;
  const changes = deps.mainChanges ? await deps.mainChanges(meta.mainCommit, main) : '';
  return {
    main,
    note: [section('planning-main-moved', { commit: main.slice(0, 10) }), changes]
      .filter(Boolean)
      .join('\n\n'),
  };
}

/**
 * The chat link after a resume: the same session keeps its Remote Control chat (A1665), so its
 * link stays when Claude Code reports none in time; a copy with a new id gets only its own.
 */
function chatAfter(
  meta: PlanMeta,
  resumed: { readonly sessionId?: string; readonly chatUrl?: string },
): string | undefined {
  if (resumed.chatUrl) return resumed.chatUrl;
  return resumed.sessionId && resumed.sessionId === meta.sessionId ? meta.chatUrl : undefined;
}

/** Every message to a resumed session says where the issue's images are (A1277). */
const imagesReminder = (images: string): string => section('planning-images', { images });

/**
 * A resume that could only start a copy has a new chat link (A1665): the issue gets it, so
 * Ryan's chat in the Claude app reaches the session that is running, with the new terminal
 * command beside it (A1286). The same session resumed keeps its link, and nothing is posted.
 */
async function postNewChat(
  deps: PlanDeps,
  issue: number,
  before: PlanMeta,
  after: PlanMeta,
  marker: string,
): Promise<void> {
  if (!after.chatUrl || after.chatUrl === before.chatUrl) return;
  await deps.comment(
    issue,
    ['Planning resumed.', chatLines(after).filter(Boolean).join('\n'), marker].join('\n\n'),
  );
}

/** How many times the session gets to fix a plan that breaks the contract before Ryan hears. */
const MAX_CONTRACT_FIXES = 2;

function versionsText(v: { planVersion: number; designVersion: number | null } | null): string {
  if (!v) return '';
  return `: plan v${v.planVersion}${v.designVersion === null ? '' : `, design v${v.designVersion}`}`;
}

/** Structured questions for the issue: each with its options, the proposal first. */
function questionsText(questions: readonly PlanQuestion[]): string {
  if (questions.length === 0) return '';
  return [
    'Pick an answer in the Factory UI, or reply here:',
    ...questions.map(
      (q) => `- **${q.text}**\n${q.options.map((o, i) => `  ${i + 1}. ${o}`).join('\n')}`,
    ),
  ].join('\n');
}

async function advanceAsk(
  deps: PlanDeps,
  input: PlanInput,
  meta: PlanMeta,
  now: Date,
  open: string[],
): Promise<PlanningAction> {
  const { item } = input;
  await deps.comment(
    item.number,
    `${open.join('\n\n')}\n\nClear Blocked to resume planning.\n\n${formatMarker({ issue: String(item.number), event: 'plan-asked' })}`,
  );
  await deps.setBlocked(item);
  if (meta.sessionId) await deps.stop(meta.sessionId);
  writeMeta(input.files, { ...meta, askedAt: now.toISOString() });
  return { kind: 'ask', open };
}
