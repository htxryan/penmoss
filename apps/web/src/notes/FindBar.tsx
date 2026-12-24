/**
 * Find and Replace in the open note (PEN-360): a bar under the note's top bar, the same on the
 * Mac, the web and (natively) Android. One row finds (the query, "3 of 12", previous, next, Find
 * Options and close); a second, shown with the chevron or ⌘⌥F, replaces. Enter and Shift+Enter
 * step through matches; Enter in Replace With replaces, ⌘Enter replaces all; Esc closes.
 */
import { DEFAULT_FIND_OPTIONS, findCountLabel, type FindOptions } from '@penmoss/core/find';
import { withKeys } from '@penmoss/editor/keys';
import { Icon } from '@penmoss/ui/icons';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from 'react';
import { useKeys } from '../commands';
import { ConfirmDialog, Menu } from '../shell';
import type { FindTarget } from '@penmoss/editor';

/** The last query and options, for the next time the bar opens (this page only). */
let last: { query: string; options: FindOptions } = { query: '', options: DEFAULT_FIND_OPTIONS };

const OPTION_ITEMS: ReadonlyArray<{ key: keyof FindOptions; label: string; event: string }> = [
  { key: 'matchCase', label: 'Match Case', event: 'editor.find.match-case' },
  { key: 'wholeWord', label: 'Whole Word', event: 'editor.find.whole-word' },
  { key: 'regex', label: 'Regular Expression', event: 'editor.find.regex' },
];

export interface FindBarRequest {
  /** Show the Replace row. */
  readonly replace: boolean;
  /** Text to search for (the selection when the bar opened), else the last query. */
  readonly query?: string | undefined;
  /** Bumped on each request, so asking again refocuses the field. */
  readonly seq: number;
  /** Step to the next (1) or previous (-1) match (Find Next and Previous while the bar shows). */
  readonly step?: 1 | -1 | undefined;
  /** Focus the bar's field; false for a step asked from the keyboard while it shows. */
  readonly focus?: boolean | undefined;
}

export function FindBar({
  target,
  request,
  onClose,
}: {
  readonly target: FindTarget;
  readonly request: FindBarRequest;
  readonly onClose: () => void;
}) {
  const [query, setQuery] = useState(request.query ?? last.query);
  const [replacement, setReplacement] = useState('');
  const [options, setOptions] = useState<FindOptions>(last.options);
  const [showReplace, setShowReplace] = useState(request.replace);
  // Replace All asks first (PEN-360): how many matches, and what they become.
  const [confirming, setConfirming] = useState(false);
  const summary = useSyncExternalStore(target.subscribe, target.summary);
  const findField = useRef<HTMLInputElement>(null);
  const replaceField = useRef<HTMLInputElement>(null);
  const nextKeys = useKeys('note.findNext');
  const previousKeys = useKeys('note.findPrevious');

  // Each request (⌘F again, ⌘⌥F) may show Replace and bring a new query, applied as it renders
  // so that the Replace field is there to focus.
  const [seen, setSeen] = useState(request);
  if (seen !== request) {
    setSeen(request);
    if (request.replace) setShowReplace(true);
    if (request.query !== undefined) setQuery(request.query);
  }
  useEffect(() => {
    if (request.focus === false) return;
    const field = request.replace && target.editable ? replaceField : findField;
    const take = () => {
      if (document.activeElement === field.current) return;
      field.current?.focus();
      field.current?.select();
    };
    // At once, so a letter typed right after the keys is the query's; and again once what opened
    // it (the palette, a menu) has given the focus back. Not from the bar's own other field: whoever
    // moved there in between types there.
    if (document.activeElement === field.current) field.current?.select();
    take();
    requestAnimationFrame(() => {
      if (!field.current?.closest('.find-bar')?.contains(document.activeElement)) take();
    });
  }, [request, target]);

  // Search as the query or the options change.
  useEffect(() => {
    last = { query, options };
    target.search(query, options);
  }, [query, options, target]);

  // Find Next or Previous while the bar shows. (With it closed, opening it goes to the first
  // match after the caret, which is the next one.)
  useEffect(() => {
    if (request.step && request.focus === false) target.step(request.step);
  }, [request, target]);

  // Closing (or leaving the note) clears the matches.
  useEffect(() => () => target.close(), [target]);

  const { replaceable } = summary;
  const canReplace = target.editable && replaceable > 0;
  const inLinks = summary.count - replaceable;
  const step = (dir: 1 | -1) => target.step(dir);
  const replace = () => target.replace(replacement);
  const replaceAll = () => {
    if (canReplace) setConfirming(true);
  };
  // Back to the replacement after a button or the confirm: the buttons may now be disabled (no
  // matches left), and a disabled button drops focus out of the bar, where Esc can't close it.
  const fromButton = (action: () => void) => () => {
    action();
    replaceField.current?.focus();
  };
  const endConfirm = (replace: boolean) => {
    setConfirming(false);
    if (replace) target.replaceAll(replacement);
  };
  // Once the confirm has gone (its own focus return lands on a button that may be disabled now).
  const wasConfirming = useRef(false);
  useLayoutEffect(() => {
    if (wasConfirming.current && !confirming) replaceField.current?.focus();
    wasConfirming.current = confirming;
  }, [confirming]);
  const close = () => {
    target.close();
    target.focus();
    onClose();
  };

  const onFindKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      step(event.shiftKey ? -1 : 1);
    }
  };
  const onReplaceKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (event.metaKey || event.ctrlKey) replaceAll();
      else replace();
    }
  };
  // Esc closes the bar from any of its controls; an open Find Options menu takes it first.
  const onBarKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      close();
    }
  };

  const label = findCountLabel(summary);
  const anyOption = options.matchCase || options.wholeWord || options.regex;
  const canStep = summary.count > 0;

  return (
    <>
      <div
        className="find-bar"
        role="search"
        aria-label="Find in Note"
        data-testid="find-bar"
        onKeyDown={onBarKey}
      >
        <div className="find-row">
          <button
            type="button"
            className="icon-btn find-toggle"
            aria-label={showReplace ? 'Hide Replace' : 'Show Replace'}
            data-tip={showReplace ? 'Hide Replace' : 'Show Replace'}
            aria-expanded={showReplace}
            data-event="editor.find.toggle-replace"
            data-ui="item"
            data-testid="find-toggle-replace"
            hidden={!target.editable}
            onClick={() => setShowReplace(!showReplace)}
          >
            <Icon name={showReplace ? 'chevD' : 'chevR'} size={16} />
          </button>
          <input
            ref={findField}
            className="find-field"
            type="search"
            aria-label="Find in Note"
            placeholder="Find in Note"
            spellCheck={false}
            autoComplete="off"
            value={query}
            aria-invalid={summary.pattern === 'invalid'}
            data-testid="find-query"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onFindKey}
          />
          <span
            className="find-count"
            role="status"
            aria-live="polite"
            data-invalid={summary.pattern === 'invalid' ? '' : undefined}
            data-testid="find-count"
          >
            {label}
          </span>
          <button
            type="button"
            className="icon-btn"
            aria-label="Previous Match"
            data-tip={withKeys('Previous Match', previousKeys)}
            data-event="editor.find.previous"
            data-ui="item"
            data-testid="find-previous"
            disabled={!canStep}
            onClick={() => step(-1)}
          >
            <Icon name="chevU" size={16} />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Next Match"
            data-tip={withKeys('Next Match', nextKeys)}
            data-event="editor.find.next"
            data-ui="item"
            data-testid="find-next"
            disabled={!canStep}
            onClick={() => step(1)}
          >
            <Icon name="chevD" size={16} />
          </button>
          <Menu
            label="Find Options"
            icon="sliders"
            className={anyOption ? 'icon-btn find-options-on' : 'icon-btn'}
            testId="find-options"
            data-event="editor.find.options"
          >
            {OPTION_ITEMS.map((item) => (
              <button
                key={item.key}
                type="button"
                role="menuitemcheckbox"
                aria-checked={options[item.key]}
                tabIndex={-1}
                className="menu-item"
                data-ui="item"
                data-event={item.event}
                data-testid={`find-option-${item.key}`}
                onClick={() => setOptions({ ...options, [item.key]: !options[item.key] })}
              >
                {/* controls.css writes On at a checked item's end, as in the app's other menus. */}
                <span className="menu-label">{item.label}</span>
              </button>
            ))}
          </Menu>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close Find"
            data-tip="Close Find (Esc)"
            data-event="editor.find.close"
            data-ui="dismiss"
            data-testid="find-close"
            onClick={close}
          >
            <Icon name="close" size={16} />
          </button>
        </div>
        {showReplace && target.editable ? (
          <div className="find-row find-replace-row">
            <input
              ref={replaceField}
              className="find-field"
              type="text"
              aria-label="Replace With"
              placeholder="Replace With"
              spellCheck={false}
              autoComplete="off"
              value={replacement}
              data-testid="find-replacement"
              aria-keyshortcuts="Enter"
              onChange={(event) => setReplacement(event.target.value)}
              onKeyDown={onReplaceKey}
            />
            <button
              type="button"
              className="find-action"
              data-tip="Replace (Enter)"
              data-event="editor.find.replace"
              data-ui="submit"
              data-testid="find-replace"
              disabled={!canReplace}
              onClick={fromButton(replace)}
            >
              Replace
            </button>
            <button
              type="button"
              className="find-action"
              data-tip={withKeys('Replace All…', ['Mod+Enter'])}
              data-event="editor.find.replace-all"
              data-ui="submit"
              data-testid="find-replace-all"
              disabled={!canReplace}
              onClick={replaceAll}
            >
              Replace All…
            </button>
          </div>
        ) : null}
      </div>
      {confirming ? (
        <ConfirmDialog
          title={replaceable === 1 ? 'Replace 1 Match?' : `Replace All ${replaceable} Matches?`}
          dialog="findReplaceAll"
          testId="find-replace-all-confirm"
          onCancel={() => endConfirm(false)}
          onSubmit={() => endConfirm(true)}
        >
          <p>
            {replacement === ''
              ? 'Each is taken out of the note.'
              : `Each becomes “${replacement}”.`}{' '}
            Undo takes them all back.
            {inLinks > 0
              ? inLinks === 1
                ? ' The one in a link stays.'
                : ` The ${inLinks} in links stay.`
              : ''}
          </p>
          <div className="confirm-actions">
            <button
              data-ui="dismiss"
              type="button"
              className="btn"
              data-event="editor.find.replace-all-cancel"
              onClick={() => endConfirm(false)}
            >
              Cancel
            </button>
            <button
              data-ui="submit"
              type="submit"
              className="btn primary"
              data-autofocus
              data-event="editor.find.replace-all-confirm"
            >
              Replace All
            </button>
          </div>
        </ConfirmDialog>
      ) : null}
    </>
  );
}
