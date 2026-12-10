import { useCallback } from 'react';
import { useSource } from '../sources/hooks';

/**
 * After a Send to, or Ryan's comment in a thread sent to a session (A1061, A1072): the notebook
 * syncs at once and watches the thread for its reply.
 */
export function useAgentSent(noteId: string): (threadId: string) => void {
  const source = useSource();
  return useCallback(
    (threadId: string) => void source?.agentSent(noteId, threadId).catch(() => undefined),
    [source, noteId],
  );
}
