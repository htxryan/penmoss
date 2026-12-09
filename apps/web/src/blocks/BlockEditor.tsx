/**
 * A plug-in block's editor (PEN-296 T10; the drawing editor of PEN-28): the plug-in's frame over
 * the whole window, under the app's bar. The bar is the window's title bar while it is open
 * (R2-17, R2-18): it drags the window in the Mac app, the traffic lights before it, then Back,
 * Forward and the pin as the app's own title bar has them, the editor's title, and Cancel and
 * Done. Done, Back and Forward ask the frame for the block (`block.finish`) and keep it, then
 * Back and Forward go. A file the frame saves (Save To…, Export Image…) is a download, which the
 * Mac app asks where to put (R2-19).
 */
import { Icon } from '@penmoss/ui/icons';
import type { PluginBlockType, PluginGrant } from '@penmoss/plugins';
import { startBlockFrame, type BlockResult, type FramePlatform } from '@penmoss/plugins/frame';
import { useEffect, useRef, useState } from 'react';
import { macWindowStore, useMacWindowState } from '../desktop/mac-window';
import { historyPlace } from '../router';
import { useTrackedDialog } from '../analytics/dialog';
import { showToast } from '../toasts/toasts';
import { frameHost, frameTheme, signFrame } from '../plugins/frame/frames';
import { OpenLinkDialog } from '../plugins/frame/PluginFrame';

/** Where the window goes once the block is kept: the bar's Back or Forward. */
export type BlockStep = 'back' | 'forward';

export interface BlockEditorProps {
  readonly type: PluginBlockType;
  readonly grant: Pick<PluginGrant, 'network'>;
  /** Where the frame loads the plug-in's files from. */
  readonly files: { readonly assets: string } | { readonly files: ReadonlyMap<string, Uint8Array> };
  /** The block's source, or null for a new block. */
  readonly source: Uint8Array | null;
  /** Done's block, stored; throws when it can't be (the frame says why). */
  readonly onDone: (result: BlockResult, step: BlockStep | null) => Promise<void>;
  /** Cancel, or the frame closing a new block left empty. */
  readonly onCancel: () => void;
  /** The app's commands: the bar's pin runs `window.keepOnTop`, as the app's own pin does. */
  readonly commands?: { run(id: string): unknown };
}

/** Saves a file the frame made, as a download the browser (or the Mac app) asks where to put. */
function download(file: { name: string; type: string; bytes: Uint8Array }): void {
  const url = URL.createObjectURL(new Blob([file.bytes as BlobPart], { type: file.type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function BlockEditor({
  type,
  grant,
  files,
  source,
  onDone,
  onCancel,
  commands,
}: BlockEditorProps) {
  const tracked = useTrackedDialog('drawing');
  const [url, setUrl] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  /** What the editor shows now, in its own words (`block.status`). */
  const [status, setStatus] = useState('');
  const finish = useRef<() => boolean>(() => false);
  /** The bar's Back or Forward, if one asked for the block. */
  const step = useRef<BlockStep | null>(null);
  const asking = useRef(false);

  // Back and Forward as the window has them now; nothing navigates while the editor is open.
  const [place] = useState(historyPlace);
  const { keepOnTop } = useMacWindowState();
  const pinnable = macWindowStore() !== null;
  /** A block is named as the slash menu names it. */
  const title = `${source === null ? 'New' : 'Edit'} ${type.name}`;

  // The latest callbacks, for the frame started once.
  const latest = useRef({ onDone, onCancel, tracked });
  useEffect(() => {
    latest.current = { onDone, onCancel, tracked };
  });

  useEffect(() => {
    let live = true;
    let dispose: (() => void) | null = null;
    const platform: FramePlatform = {
      host: frameHost,
      sign: signFrame,
      theme: frameTheme,
      attachment: () => Promise.resolve(null),
    };
    void (async () => {
      try {
        const started = await startBlockFrame({
          platform,
          plugin: { id: type.plugin.id, name: type.plugin.manifest.name },
          grant,
          ...files,
          entry: type.block.editor,
          open: { source, title, dark: frameTheme().dark },
          picture: type.picture,
          actions: {
            saving: (busy) => setSaving(busy),
            done: async (result) => {
              await latest.current.onDone(result, step.current);
              latest.current.tracked.done();
            },
            cancel: () => latest.current.onCancel(),
            status: setStatus,
            saveFile: download,
          },
          ui: {
            toast: (text, tone) => showToast({ text, tone }),
            openNote: () => undefined,
            openLink: (href) => {
              if (asking.current) return;
              asking.current = true;
              setLink(href);
            },
          },
        });
        if (!live) {
          started.dispose();
          return;
        }
        dispose = started.dispose;
        finish.current = started.finish;
        if (started.url) setUrl(started.url);
        else setProblem('Plug-ins can’t open here.');
      } catch (error) {
        if (live) setProblem(error instanceof Error ? error.message : String(error));
      }
    })();
    return () => {
      live = false;
      dispose?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one frame per editor.
  }, []);

  const done = (go: BlockStep | null) => {
    if (saving) return;
    step.current = go;
    finish.current();
  };

  const answered = (open: boolean) => {
    if (open && link) window.open(link, '_blank', 'noopener');
    asking.current = false;
    setLink(null);
  };

  return (
    <div
      className="drawing-editor"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      aria-description={status || undefined}
      data-testid="drawing-editor"
      data-block={type.id}
      data-status={status}
    >
      <div className="drawing-editor-canvas">
        {problem ? (
          <p className="plugin-frame-problem" role="alert" data-testid="drawing-editor-problem">
            {type.plugin.manifest.name} couldn’t open: {problem}
          </p>
        ) : url ? (
          <iframe
            sandbox="allow-scripts"
            src={url}
            title={title}
            data-testid="drawing-editor-frame"
            data-plugin={type.plugin.id}
            // The editor takes the keys at once, as it did in the app's own page.
            onLoad={(event) => event.currentTarget.focus()}
          />
        ) : null}
      </div>
      {/* The bar comes after the canvas, though it shows above it: in the Mac app a later region
          wins over an earlier one, so the bar's own drag region must come last (R2-17). */}
      <div className="drawing-editor-bar" data-testid="drawing-editor-bar">
        {/* As the app's title bar starts (A943, A720): Back and Forward, then the pin. */}
        <div className="note-top-lead drawing-editor-lead">
          <nav className="history-nav" aria-label="History">
            <span className="history-pair">
              <button
                type="button"
                className="icon-btn history-half"
                data-ui="submit"
                data-event="drawing.back"
                aria-label="Back"
                data-tip={`Keep the ${type.name} and Go Back`}
                disabled={!place.back || saving || !url}
                data-testid="drawing-editor-back"
                onClick={() => done('back')}
              >
                <Icon name="navBack" size={16} />
              </button>
              <button
                type="button"
                className="icon-btn history-half"
                data-ui="submit"
                data-event="drawing.forward"
                aria-label="Forward"
                data-tip={`Keep the ${type.name} and Go Forward`}
                disabled={!place.forward || saving || !url}
                data-testid="drawing-editor-forward"
                onClick={() => done('forward')}
              >
                <Icon name="navForward" size={16} />
              </button>
            </span>
          </nav>
          {commands && pinnable ? (
            <button
              type="button"
              className="icon-btn keep-on-top"
              data-command="window.keepOnTop"
              aria-label="Keep on Top"
              aria-pressed={keepOnTop}
              data-tip={
                keepOnTop ? 'Kept on top of other apps: click to stop' : 'Keep on Top of Other Apps'
              }
              data-testid="drawing-editor-pin"
              onClick={() => commands.run('window.keepOnTop')}
            >
              <Icon name="pin" size={18} />
            </button>
          ) : null}
        </div>
        <span className="drawing-editor-title">{title}</span>
        <span className="drawing-editor-actions">
          <button
            type="button"
            className="btn drawing-editor-cancel"
            data-ui="dismiss"
            data-event="drawing.cancel"
            onClick={onCancel}
          >
            <Icon name="close" size={14} />
            Cancel
          </button>
          <button
            type="button"
            className="btn primary drawing-editor-done"
            data-ui="submit"
            data-event="drawing.done"
            disabled={saving || !url}
            onClick={() => done(null)}
          >
            <Icon name="check" size={14} />
            {saving ? 'Saving…' : 'Done'}
          </button>
        </span>
      </div>
      {link && (
        <OpenLinkDialog
          name={type.plugin.manifest.name}
          link={link}
          onCancel={() => answered(false)}
          onOpen={() => answered(true)}
        />
      )}
    </div>
  );
}
