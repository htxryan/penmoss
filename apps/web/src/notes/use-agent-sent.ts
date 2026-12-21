import { useCallback } from 'react';
import { useSource } from '../sources';
import { bestEffort } from '@penmoss/core/best-effort';

/**
 * After a Send to, or Ryan's comment in a thread sent to a session (A1061, A1072): the notebook
 * syncs at once and watches the thread for its reply.
 */
export function useAgentSent(noteId: string): (threadId: string) => void {
  const source = useSource();
  return useCallback(
    (threadId: string) => void bestEffort(source?.agentSent(noteId, threadId)),
    [source, noteId],
  );
}
