/**
 * The view each base showed last in this window, so coming back keeps it; an embed's Open Base
 * shows the view the embed showed (PEN-375).
 */
export const shownViews = new Map<string, string>();

/** Opens a base at a view next time its page shows. */
export function showBaseView(id: string, viewId: string): void {
  if (viewId) shownViews.set(id, viewId);
}
