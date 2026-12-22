/** Applying a planned move (A1980): the tree's drags and Move to Folder say a refusal alike. */
import { WorkspaceError } from '@penmoss/model/workspace';
import type { MovePlan } from './model';
import type { Workspace } from './service';

type AppliedPlan =
  | { readonly type: 'moved' }
  | { readonly type: 'noop' }
  | { readonly type: 'refused'; readonly reason: string };

/** Applies `plan`; a move the plan or the workspace refuses comes back with why, as a sentence. */
export function applyMovePlan(workspace: Workspace, plan: MovePlan): AppliedPlan {
  if (plan.type === 'refused') return { type: 'refused', reason: plan.reason };
  if (plan.type === 'noop') return { type: 'noop' };
  try {
    workspace.apply(plan);
    return { type: 'moved' };
  } catch (error) {
    if (!(error instanceof WorkspaceError)) throw error;
    return { type: 'refused', reason: `${error.message}.` };
  }
}
