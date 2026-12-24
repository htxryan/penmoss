import { ariaKeyShortcuts, formatCombo } from '@penmoss/editor/keys';
import { Select } from '@penmoss/ui/controls/Select';
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useNotes } from '../notes';
import { useSourcesState } from '../sources';
import { useWorkspace } from '../workspace';
import { captureStart } from './into';
import {
  captureDestinationOf,
  capturePageTextOf,
  captureScreenshotOf,
  type CaptureDestination,
} from '@penmoss/core/settings';
import { ClipError, clipProblem, linkIn, type ClipHost } from '@penmoss/core/clip';
import { saveCapture, type SavedCapture } from './save';
import { useTypedLength } from '../analytics';
import { desktop } from '@penmoss/host-api';
import { clipCapture, recordLinkOnly } from './clip';

const SAVE_KEYS = 'Mod+Enter';

/**
 * The quick-capture form (T30): a text field, where it goes (today's note or
 * a new note in Inbox), ⌘Enter (Ctrl+Enter) to save and Escape to cancel.
 * Used by the app's Capture dialog and the Mac capture window. It starts on
 * the default chosen in Settings → Daily Notes every time; choosing the other
 * here is for this capture only (T51 item 19, A947).
 *
 * What is typed is a draft until it is saved or cancelled: the Mac window
 * hides when it loses focus (a notification, a stray click), and shown again
 * it still has the text (T30 review).
 *
 * A capture holding a link shows Save Page Text and Save Screenshot (PEN-213), starting from
 * Settings → Quick Capture; with either ticked the page goes in a new note in Inbox, fetched by
 * the host (`clip.ts`). A page that can't be saved keeps the form open with why, Save Link Only
 * and Try Again.
 */
export function CaptureForm({
  onSaved,
  onCancel,
  focusKey = 0,
  settingsKey = 0,
  prepare,
  clipHost,
}: {
  onSaved: (saved: SavedCapture) => void;
  onCancel: () => void;
  /** Changing it refocuses the field (the Mac window is shown again); the draft stays. */
  focusKey?: number;
  /**
   * Changing it says the settings may have changed (another window stored
   * them): with no draft typed, the default destination is read again.
   */
  settingsKey?: number;
  /** Runs before a save (the Mac window reads what other windows stored). */
  prepare?: () => Promise<void>;
  /** What fetches a clip's page: the Mac app's main process or the relay; none, no boxes. */
  clipHost?: ClipHost | null;
}) {
  const host = clipHost === undefined ? (desktop()?.clip ?? null) : clipHost;
  const scopedNotes = useNotes();
  const scopedWorkspace = useWorkspace();
  // Which notebook it goes into (A888, A914): chosen here when there is more than one.
  const sources = useSourcesState();
  const places = sources.all.length > 1 ? sources.all : null;
  const [into, setInto] = useState<string | null>(() => captureStart(sources));
  const target = places ? (places.find((place) => place.id === into) ?? null) : null;
  const notes = target?.notes ?? scopedNotes;
  const workspace = target?.workspace ?? scopedWorkspace;
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState('');
  // What is typed, by its length only (PEN-177): Quick Capture has no note yet.
  const typedText = useTypedLength('capture', 'body', text);
  const [destination, setDestination] = useState<CaptureDestination>(() =>
    captureDestinationOf(workspace.settings()),
  );
  const [pageText, setPageText] = useState(() => capturePageTextOf(workspace.settings()));
  const [screenshot, setScreenshot] = useState(() => captureScreenshotOf(workspace.settings()));
  const [saving, setSaving] = useState<'capture' | 'page' | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The page couldn't be saved: Save Link Only and Try Again stand in for Save. */
  const [clipFailed, setClipFailed] = useState(false);
  /** The notebook was picked for this capture (A914): it holds until the capture ends. */
  const [picked, setPicked] = useState(false);
  const [shownFor, setShownFor] = useState(focusKey);
  const [readFor, setReadFor] = useState(settingsKey);
  if (shownFor !== focusKey || readFor !== settingsKey) {
    const shown = shownFor !== focusKey;
    setShownFor(focusKey);
    setReadFor(settingsKey);
    setError(null);
    // A draft keeps the destination and notebook chosen with it. An empty form reads the
    // default destination again (A947); only a new show starts the notebook afresh, and never
    // one picked for this capture (A914).
    if (text === '') {
      const start = shown && !picked ? captureStart(sources) : into;
      if (start !== into) setInto(start);
      const place = places?.find((one) => one.id === start);
      const settings = (place?.workspace ?? workspace).settings();
      setDestination(captureDestinationOf(settings));
      setPageText(capturePageTextOf(settings));
      setScreenshot(captureScreenshotOf(settings));
    }
  }
  useLayoutEffect(() => field.current?.focus(), [focusKey]);

  /** The next capture starts on the default again (A947). */
  const reset = () => {
    setText('');
    setPicked(false);
    setClipFailed(false);
    const settings = workspace.settings();
    setDestination(captureDestinationOf(settings));
    setPageText(capturePageTextOf(settings));
    setScreenshot(captureScreenshotOf(settings));
  };

  const cancel = () => {
    reset();
    setError(null);
    onCancel();
  };

  const choosing = places !== null && target === null;
  // The link, and the boxes for it (PEN-213): a screenshot needs a host with a web view.
  const link = host ? linkIn(text) : null;
  const canShoot = Boolean(host?.render);
  const clipping = link !== null && (pageText || (canShoot && screenshot));
  /**
   * The destination rests while a page will be saved: a page always goes in a new Inbox note. Once
   * it couldn't be, Save Link Only saves the capture where chosen, so the choice is back.
   */
  const resting = clipping && !clipFailed;
  const shown: CaptureDestination = resting ? 'inbox' : destination;

  /** Saves the capture as typed, to the destination chosen (`linkOnly`: after a clip failed). */
  const saveText = async (linkOnly = false) => {
    if (saving || text.trim() === '' || choosing) return;
    setSaving('capture');
    setError(null);
    try {
      await prepare?.();
      const saved = await saveCapture(notes, workspace, text, destination);
      if (linkOnly) recordLinkOnly({ pageText, screenshot: canShoot && screenshot });
      reset();
      onSaved(saved);
    } catch (problem) {
      console.error('[capture] could not save', problem);
      setError('Could not save the capture. It is still here; try again.');
    } finally {
      setSaving(null);
    }
  };

  /** Saves the page in a new Inbox note; a failure keeps the form, with why. */
  const saveClip = async () => {
    if (saving || !host || !link || choosing) return;
    setSaving('page');
    setError(null);
    setClipFailed(false);
    try {
      await prepare?.();
      const saved = await clipCapture(host, notes, workspace, {
        text,
        url: link,
        pageText,
        screenshot: canShoot && screenshot,
      });
      reset();
      onSaved(saved);
    } catch (problem) {
      console.error('[capture] could not save the page', problem);
      setError(
        problem instanceof ClipError
          ? clipProblem(problem.reason, problem.status)
          : 'Could not save the capture. It is still here; try again.',
      );
      setClipFailed(true);
    } finally {
      setSaving(null);
    }
  };

  const save = () => (clipping ? saveClip() : saveText());

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // Escape and Return belong to an input method while it composes (Japanese, an accent).
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      event.stopPropagation();
      void save();
    }
  };

  return (
    <form
      className="capture"
      data-testid="capture-form"
      aria-labelledby={`${id}-title`}
      onKeyDown={onKeyDown}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <h2 id={`${id}-title`} className="capture-title">
        Quick Capture
      </h2>
      <label className="sr-only" htmlFor={`${id}-text`}>
        Capture
      </label>
      <textarea
        id={`${id}-text`}
        ref={field}
        className="capture-text"
        data-testid="capture-text"
        value={text}
        {...typedText}
        placeholder="What’s on your mind?"
        rows={4}
        onChange={(event) => {
          setText(event.target.value);
          setClipFailed(false);
        }}
      />
      {link ? (
        <fieldset className="capture-clip" data-testid="capture-clip">
          <legend className="sr-only">From the link</legend>
          <label>
            <input
              type="checkbox"
              data-event="capture.page-text"
              data-testid="capture-page-text"
              checked={pageText}
              onChange={(event) => {
                setPageText(event.target.checked);
                setClipFailed(false);
              }}
            />
            Save Page Text
          </label>
          {canShoot ? (
            <label>
              <input
                type="checkbox"
                data-event="capture.screenshot"
                data-testid="capture-screenshot"
                checked={screenshot}
                onChange={(event) => {
                  setScreenshot(event.target.checked);
                  setClipFailed(false);
                }}
              />
              Save Screenshot
            </label>
          ) : null}
        </fieldset>
      ) : null}
      {places ? (
        <label className="capture-into">
          <span>Into</span>
          <Select
            data-event="capture.notebook"
            data-testid="capture-into"
            value={into ?? ''}
            onChange={(event) => {
              setInto(event.target.value);
              setPicked(true);
              const place = places.find((one) => one.id === event.target.value);
              if (place) setDestination(captureDestinationOf(place.workspace.settings()));
            }}
          >
            {target === null ? (
              <option value="" disabled>
                Choose a notebook
              </option>
            ) : null}
            {places.map((place) => (
              <option key={place.id} value={place.id}>
                {place.name}
              </option>
            ))}
          </Select>
        </label>
      ) : null}
      <div className="capture-foot">
        <fieldset className="capture-dest" disabled={resting} data-testid="capture-dest">
          <legend className="sr-only">Save To</legend>
          <label>
            <input
              type="radio"
              data-event="capture.destination"
              name={`${id}-dest`}
              value="daily"
              checked={shown === 'daily'}
              onChange={() => setDestination('daily')}
            />
            Today’s Note
          </label>
          <label>
            <input
              type="radio"
              data-event="capture.destination"
              name={`${id}-dest`}
              value="inbox"
              checked={shown === 'inbox'}
              onChange={() => setDestination('inbox')}
            />
            New Note in Inbox
          </label>
        </fieldset>
        <div className="row">
          <button
            type="button"
            className="btn quiet"
            data-ui="dismiss"
            data-event="capture.cancel"
            onClick={cancel}
          >
            Cancel
          </button>
          {clipFailed ? (
            <>
              <button
                type="button"
                className="btn"
                data-ui="submit"
                data-event="capture.link-only"
                data-testid="capture-link-only"
                disabled={saving !== null}
                onClick={() => void saveText(true)}
              >
                Save Link Only
              </button>
              <button
                type="submit"
                className="btn primary"
                data-ui="submit"
                data-event="capture.try-again"
                data-testid="capture-try-again"
                disabled={saving !== null}
              >
                Try Again
              </button>
            </>
          ) : (
            <button
              type="submit"
              className="btn primary"
              data-ui="submit"
              data-event="capture.save"
              data-testid="capture-save"
              disabled={saving !== null || text.trim() === '' || choosing}
              aria-keyshortcuts={ariaKeyShortcuts([SAVE_KEYS])}
            >
              {saving === 'page' ? (
                'Saving Page…'
              ) : (
                <>
                  Save <span className="keys">{formatCombo(SAVE_KEYS)}</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>
      {resting ? (
        <p className="capture-hint" data-testid="capture-clip-hint">
          Pages always go in a new note in Inbox.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="capture-error">
          {error}
        </p>
      ) : null}
    </form>
  );
}
