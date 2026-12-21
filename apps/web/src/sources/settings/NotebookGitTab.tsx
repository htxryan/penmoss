/** A notebook page's Git tab (GitNotebooksSettings.tsx). */
import { useId, useState, type FormEvent } from 'react';
import { type GitNotebookInfo, type HostGitManage } from '@penmoss/host-api';
import { type GitSource, useGitInfo } from '..';
import { SettingRow, Switch } from '../../settings/kit';
import { type Answer } from './notebook-settings-shared';

/** Git: this notebook's commit name and email, signing, and the sign-in it uses. */
export function GitTab({
  source,
  manage,
  identity,
  answer,
  busy,
}: {
  source: GitSource;
  manage: HostGitManage | undefined;
  identity: { name: string; email: string } | null;
  answer: Answer;
  busy: boolean;
}) {
  const info = useGitInfo(source);
  const [token, setToken] = useState('');
  const id = useId();
  return (
    <div className="settings-group nset-first-group">
      <div className="settings-row nset-stack" data-setting="commit-name-and-email">
        <div className="settings-row-text">
          <span className="settings-row-label">Commit Name and Email</span>
        </div>
        <CommitIdentity
          info={info}
          manage={manage}
          identity={identity}
          answer={answer}
          busy={busy}
        />
      </div>
      <SettingRow setting="sign-commits" label="Sign Commits" labelFor={`${id}-sign`}>
        <Switch
          id={`${id}-sign`}
          checked={info.sign}
          data-event="settings.git-notebooks.sign-commits"
          data-testid="git-sign"
          onChange={(event) =>
            void answer(
              () =>
                manage?.update
                  ? manage.update(info.localId, { sign: event.target.checked })
                  : Promise.resolve(null),
              () =>
                event.target.checked
                  ? 'Signs commits as git’s configuration says.'
                  : 'Never signs this notebook’s commits.',
            )
          }
        />
      </SettingRow>
      <div className="settings-row nset-stack" data-setting="sign-in">
        <div className="settings-row-text">
          <label className="settings-row-label" htmlFor={`${id}-token`}>
            Sign-In
          </label>
          <span className="settings-row-help" data-testid="git-sign-in">
            {info.account
              ? `Syncs as ${info.account}, the GitHub account it was added with`
              : info.hasToken
                ? 'A personal access token, kept in the Keychain'
                : 'Git’s own credentials, or a personal access token for an HTTPS host that needs one'}
          </span>
        </div>
        <form
          className="git-notebook-form"
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            const value = token.trim();
            setToken('');
            void answer(
              () =>
                manage?.setToken ? manage.setToken(info.localId, value) : Promise.resolve(null),
              () => 'Kept in the Keychain. Penmoss never shows it again.',
            ).then(() => source.syncNow());
          }}
        >
          <input
            id={`${id}-token`}
            type="password"
            className="input"
            autoComplete="off"
            placeholder={
              info.account
                ? 'A token here replaces the account’s'
                : info.hasToken
                  ? 'A new token replaces the one set'
                  : 'Personal access token'
            }
            value={token}
            data-testid="git-token"
            onChange={(event) => setToken(event.target.value)}
          />
          <div className="settings-actions">
            <button
              data-event="settings.git-notebooks.token.save"
              type="submit"
              className="btn"
              data-ui="submit"
              disabled={busy || token.trim() === ''}
            >
              Save Token
            </button>
            {info.hasToken && !info.account ? (
              <button
                data-event="settings.git-notebooks.token.forget"
                data-ui="item"
                type="button"
                className="btn"
                data-testid="git-forget-token"
                disabled={busy}
                onClick={() =>
                  void answer(
                    () =>
                      manage?.setToken
                        ? manage.setToken(info.localId, null)
                        : Promise.resolve(null),
                    () => 'Forgot the token: git’s own credentials are used.',
                  )
                }
              >
                Forget Token
              </button>
            ) : null}
          </div>
        </form>
      </div>
    </div>
  );
}

/**
 * This notebook's own commit name and email (#170 F6), over the default: its GitHub account's
 * no-reply address once the Mac knows the account (PEN-399), else git's own. Empty uses the
 * default again.
 */
function CommitIdentity({
  info,
  manage,
  identity,
  answer,
  busy,
}: {
  info: GitNotebookInfo;
  manage: HostGitManage | undefined;
  identity: { name: string; email: string } | null;
  answer: <T>(
    run: () => Promise<
      | { ok: true; value: T }
      | { ok: false; error: { message: string; hostMessage?: string } }
      | null
    >,
    done: (value: T) => string,
  ) => Promise<void>;
  busy: boolean;
}) {
  const [name, setName] = useState(info.author?.name ?? '');
  const [email, setEmail] = useState(info.author?.email ?? '');
  const fallback = info.github ?? identity;
  const now = info.author ?? fallback;
  return (
    <form
      className="git-notebook-form"
      data-testid="git-author"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        const author =
          name.trim() === '' && email.trim() === ''
            ? null
            : { name: name.trim() || (fallback?.name ?? ''), email: email.trim() };
        void answer(
          () => (manage?.update ? manage.update(info.localId, { author }) : Promise.resolve(null)),
          () =>
            author
              ? `Commits as ${author.name} <${author.email}> from the next one.`
              : info.github
                ? `Commits as ${info.github.name} <${info.github.email}> from the next one.`
                : 'Commits as git’s own configuration says from the next one.',
        );
      }}
    >
      <label className="settings-field">
        <span>Commit Name</span>
        <input
          className="input"
          autoComplete="off"
          value={name}
          placeholder={fallback?.name ?? ''}
          data-testid="git-author-name"
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <label className="settings-field">
        <span>Commit Email</span>
        <input
          type="email"
          className="input"
          autoComplete="off"
          value={email}
          placeholder={fallback?.email ?? ''}
          data-testid="git-author-email"
          onChange={(event) => setEmail(event.target.value)}
        />
      </label>
      <div className="settings-actions">
        <button
          data-event="settings.git-notebooks.author.save"
          type="submit"
          className="btn"
          data-ui="submit"
          disabled={busy}
        >
          Save
        </button>
      </div>
      {now ? (
        <p className="muted" data-testid="git-author-now">
          Commits as {now.name} &lt;{now.email}&gt;
          {info.author
            ? ', this notebook’s own.'
            : info.github
              ? ', your GitHub account’s no-reply address.'
              : ', from git’s own configuration.'}
        </p>
      ) : null}
    </form>
  );
}
