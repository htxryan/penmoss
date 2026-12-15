/**
 * A page's Chat (PEN-333): a conversation about the page with a Claude Code session, in the side
 * panel. It is the page's newest open comment thread on the page as a whole that is sent to a
 * session (the same thread Comments lists), drawn as a chat: Send To picks the session, each
 * message is a reply, the session answers through the comment tools, and New Chat resolves it
 * to start again.
 */
import { isNoteThread, type CommentTarget, type PlacedThread } from '@penmoss/model/comments';
import { useState } from 'react';
import { deviceAuthor } from '../notes/comment-author';
import { deliveryText, reply, resolve, sendTo, startNoteThread } from '../notes/comments';
import { Composer, SendTo } from '../notes/CommentsPanel';
import { useAgentSent } from '../notes/use-agent-sent';
import type { OpenNote } from '../notes/open-note';
import { shortWhen } from '@penmoss/core/words';

/** The chat now: the newest open thread on the page as a whole that is sent to a session. */
function chatThread(threads: readonly PlacedThread[]): PlacedThread | null {
  const chats = threads.filter(
    ({ thread }) => thread.status === 'open' && thread.target && isNoteThread(thread),
  );
  return chats.reduce<PlacedThread | null>(
    (newest, each) => (!newest || each.thread.created > newest.thread.created ? each : newest),
    null,
  );
}

export function PageChat({
  id,
  open,
  threads,
  draftMessage,
  onDraftUsed,
}: {
  readonly id: string;
  readonly open: OpenNote;
  readonly threads: readonly PlacedThread[];
  /** Optional pre-filled message from `penmoss.chat.send()` when no session was connected yet. */
  readonly draftMessage?: string | null;
  readonly onDraftUsed?: () => void;
}) {
  const chat = chatThread(threads)?.thread ?? null;
  const [target, setTarget] = useState<CommentTarget | null>(null);
  const sent = useAgentSent(id);
  const replica = open.replica;
  const shownTarget = chat?.target ?? target;
  const send = (body: string) => {
    onDraftUsed?.();
    if (chat) {
      if (reply(replica, chat.id, body, deviceAuthor())) sent(chat.id);
      return;
    }
    if (!target) return;
    sent(startNoteThread(replica, body, deviceAuthor(), target));
  };
  const messages = chat?.comments.filter((comment) => !comment.removed) ?? [];
  const delivery = chat ? deliveryText(chat) : null;
  return (
    <section className="page-chat" aria-label="Chat" data-testid="page-chat">
      <div className="page-chat-head">
        <SendTo
          value={shownTarget}
          testId="page-chat-send-to"
          draft={!chat}
          onChange={(next) => {
            if (chat) {
              if (sendTo(replica, chat.id, next)) sent(chat.id);
            } else setTarget(next);
          }}
        />
        {chat ? (
          <button
            type="button"
            className="btn quiet"
            data-ui="item"
            data-event="page.chat.new"
            data-testid="page-chat-new"
            onClick={() => resolve(replica, chat.id, false, deviceAuthor())}
          >
            New Chat
          </button>
        ) : null}
      </div>
      {messages.length === 0 ? (
        <p className="page-chat-empty muted" data-testid="page-chat-empty">
          Ask a Claude Code session to change this page. It answers here.
        </p>
      ) : (
        <ol className="page-chat-list" data-testid="page-chat-list">
          {messages.map((message) => (
            <li
              key={message.id}
              className="page-chat-message"
              data-author={message.author.kind}
              data-testid="page-chat-message"
            >
              <p className="page-chat-meta">
                {message.author.kind === 'agent' ? '✦ ' : ''}
                <span data-user-text="">{message.author.label}</span> · {shortWhen(message.at)}
              </p>
              <p className="page-chat-body" data-user-text="">
                {message.body}
              </p>
            </li>
          ))}
        </ol>
      )}
      {delivery ? (
        <p className="page-chat-delivery muted" role="status" data-testid="page-chat-delivery">
          {delivery}
        </p>
      ) : null}
      {shownTarget ? (
        <Composer
          key={draftMessage ?? ''}
          label="Send"
          placeholder="Message"
          initial={draftMessage ?? ''}
          testId="page-chat-composer"
          data-event="page.chat.send"
          onSend={send}
        />
      ) : draftMessage ? (
        <p className="page-chat-empty muted" data-testid="page-chat-draft-hint">
          Pick a session above in Send To… to send your message.
        </p>
      ) : null}
    </section>
  );
}
