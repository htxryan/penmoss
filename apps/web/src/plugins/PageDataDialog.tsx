/**
 * Page Data… (PEN-342 T5): inspect a page's saved CRDT keys and collections live, delete single
 * entries, export JSON or CSV, or clear all saved data with confirmation. Shares the same copy
 * and structure as Android's PageDataDialog.kt.
 */
import { counted } from '@penmoss/core/words';
import {
  clearPageData,
  collectionToCsv,
  deletePageKv,
  deletePageRecord,
  pageDataStats,
  readPageData,
  serializePageData,
  type PageDataSnapshot,
  type PageDataStats,
} from '@penmoss/model/page-data';
import { Icon } from '@penmoss/ui/icons';
import { Select } from '@penmoss/ui/controls/Select';
import type * as Y from '@y/y';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useTrackedDialog } from '../analytics/dialog';
import { ConfirmDialog } from '../shell/ConfirmDialog';
import { DialogClose } from '../shell/DialogClose';
import { ModalOverlay } from '../shell/ModalOverlay';
import { Segmented } from '../shell/Segmented';

type DataTab = 'keys' | 'collections' | 'json';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function downloadText(filename: string, text: string, mime: string): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function safeFileName(title: string): string {
  return (title.trim() || 'page').replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 80);
}

export function PageDataDialog({
  title,
  doc,
  onClose,
}: {
  readonly title: string;
  readonly doc: Y.Doc;
  readonly onClose: () => void;
}) {
  const titleId = useId();
  const tabName = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useTrackedDialog('pageData');

  useLayoutEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    return () => {
      if (previous && document.contains(previous)) previous.focus();
    };
  }, []);

  const [state, setState] = useState<{
    readonly snap: PageDataSnapshot;
    readonly stats: PageDataStats;
    readonly json: string;
  }>(() => ({
    snap: readPageData(doc),
    stats: pageDataStats(doc),
    json: serializePageData(doc) ?? '',
  }));

  useEffect(() => {
    const refresh = () =>
      setState({
        snap: readPageData(doc),
        stats: pageDataStats(doc),
        json: serializePageData(doc) ?? '',
      });
    refresh();
    doc.on('update', refresh);
    return () => doc.off('update', refresh);
  }, [doc]);

  const [tab, setTab] = useState<DataTab>('keys');
  const [selectedCollection, setSelectedCollection] = useState<string>('');
  const [confirmClear, setConfirmClear] = useState(false);

  const collectionNames = Object.keys(state.snap.collections);
  const activeCollection =
    selectedCollection && collectionNames.includes(selectedCollection)
      ? selectedCollection
      : (collectionNames[0] ?? '');

  const keyEntries: { readonly key: string; readonly shared: boolean; readonly value: unknown }[] =
    [
      ...Object.entries(state.snap.kv).map(([key, value]) => ({ key, shared: false, value })),
      ...Object.entries(state.snap.shared ?? {}).map(([key, value]) => ({
        key,
        shared: true,
        value,
      })),
    ];

  const totalKeys = state.stats.keyCount + state.stats.sharedKeyCount;
  const empty = totalKeys === 0 && state.stats.recordCount === 0;
  const activeRows = activeCollection ? (state.snap.collections[activeCollection] ?? []) : [];

  const summary = empty
    ? '0 Keys · 0 Collections · 0 B'
    : `${counted(totalKeys, 'Key', 'Keys')} · ${counted(state.stats.collectionCount, 'Collection', 'Collections')} (${counted(state.stats.recordCount, 'Record', 'Records')}) · ${formatBytes(state.stats.bytes)}`;

  return (
    <>
      <ModalOverlay
        testId="page-data-overlay"
        className="page-data-dialog"
        labelledBy={titleId}
        dialogTestId="page-data-dialog"
        dialogRef={dialogRef}
        onClose={onClose}
        onEscape={() => {
          if (!confirmClear) onClose();
        }}
      >
        <div className="page-data-head">
          <div className="page-data-head-words">
            <h2 id={titleId} className="t-group-head">
              Page Data
            </h2>
            <p className="t-meta page-data-summary" data-testid="page-data-summary">
              {summary}
            </p>
          </div>
          <DialogClose
            ref={closeRef}
            label="Close Page Data"
            onClose={onClose}
            testId="page-data-close"
          />
        </div>

        <div className="page-data-body">
          {empty ? (
            <p className="t-body page-data-empty" data-testid="page-data-empty">
              This page hasn’t saved any data yet.
            </p>
          ) : (
            <>
              <div className="page-data-controls">
                <Segmented
                  name={tabName}
                  label="Data View"
                  testId="page-data-tabs"
                  value={tab}
                  event="page.data.tab"
                  options={[
                    { value: 'keys', label: 'Keys', testId: 'page-data-tab-keys' },
                    {
                      value: 'collections',
                      label: 'Collections',
                      testId: 'page-data-tab-collections',
                    },
                    { value: 'json', label: 'JSON', testId: 'page-data-tab-json' },
                  ]}
                  onChange={(next) => setTab(next)}
                />
                {tab === 'collections' && collectionNames.length > 1 ? (
                  <Select
                    aria-label="Collection"
                    value={activeCollection}
                    data-event="page.data.collection"
                    onChange={(event) => setSelectedCollection(event.target.value)}
                  >
                    {collectionNames.map((name) => (
                      <option key={name} value={name}>
                        {name} ({state.snap.collections[name]?.length ?? 0})
                      </option>
                    ))}
                  </Select>
                ) : null}
              </div>

              {tab === 'keys' ? (
                keyEntries.length === 0 ? (
                  <p className="t-meta page-data-empty" data-testid="page-data-keys-empty">
                    No keys saved.
                  </p>
                ) : (
                  <ul className="page-data-list" data-testid="page-data-keys">
                    {keyEntries.map((entry) => (
                      <li
                        key={`${entry.shared ? 's:' : 'p:'}${entry.key}`}
                        className="page-data-row"
                        data-testid="page-data-key-row"
                      >
                        <div className="page-data-row-words">
                          <span className="t-row-label page-data-key" data-user-text="">
                            {entry.key}
                            {entry.shared ? ' (Shared)' : ''}
                          </span>
                          <span className="t-meta page-data-val" data-user-text="">
                            {JSON.stringify(entry.value)}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={`Delete ${entry.key}`}
                          data-ui="item"
                          data-tip="Delete"
                          data-event="page.data.delete-item"
                          data-testid={`page-data-delete-key-${entry.key}`}
                          onClick={() => {
                            deletePageKv(doc, entry.key, { shared: entry.shared });
                          }}
                        >
                          <Icon name="trash" size={14} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )
              ) : null}

              {tab === 'collections' ? (
                activeRows.length === 0 ? (
                  <p className="t-meta page-data-empty" data-testid="page-data-collections-empty">
                    No collections saved.
                  </p>
                ) : (
                  <ul className="page-data-list" data-testid="page-data-records">
                    {activeRows.map((row) => {
                      const fields = Object.entries(row)
                        .filter(([k]) => k !== 'id' && k !== 'createdAt' && k !== 'updatedAt')
                        .map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
                        .join(' · ');
                      return (
                        <li
                          key={row.id}
                          className="page-data-row"
                          data-testid="page-data-record-row"
                        >
                          <div className="page-data-row-words">
                            <span className="t-row-label page-data-key" data-user-text="">
                              {activeCollection} / {row.id}
                            </span>
                            <span className="t-meta page-data-val" data-user-text="">
                              {fields || row.createdAt}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="icon-btn"
                            aria-label={`Delete ${row.id}`}
                            data-ui="item"
                            data-tip="Delete"
                            data-event="page.data.delete-item"
                            data-testid={`page-data-delete-record-${row.id}`}
                            onClick={() => {
                              deletePageRecord(doc, activeCollection, row.id);
                            }}
                          >
                            <Icon name="trash" size={14} />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )
              ) : null}

              {tab === 'json' ? (
                <pre
                  className="page-data-json t-code"
                  data-testid="page-data-json"
                  data-user-text=""
                >
                  {state.json}
                </pre>
              ) : null}
            </>
          )}
        </div>

        <div className="page-data-foot">
          <div className="page-data-exports">
            <button
              type="button"
              className="btn"
              disabled={empty}
              data-ui="submit"
              data-event="page.data.export"
              data-testid="page-data-export-json"
              onClick={() => {
                downloadText(
                  `${safeFileName(title)}-data.json`,
                  state.json,
                  'application/json;charset=utf-8',
                );
              }}
            >
              Export JSON
            </button>
            {tab === 'collections' && activeRows.length > 0 ? (
              <button
                type="button"
                className="btn"
                data-ui="submit"
                data-event="page.data.export"
                data-testid="page-data-export-csv"
                onClick={() => {
                  downloadText(
                    `${safeFileName(title)}-${activeCollection}.csv`,
                    collectionToCsv(activeRows),
                    'text/csv;charset=utf-8',
                  );
                }}
              >
                Export CSV
              </button>
            ) : null}
          </div>
          <button
            type="button"
            className="btn danger"
            disabled={empty}
            data-ui="submit"
            data-event="page.data.clear"
            data-testid="page-data-clear"
            onClick={() => setConfirmClear(true)}
          >
            Clear Data…
          </button>
        </div>
      </ModalOverlay>

      {confirmClear ? (
        <ConfirmDialog
          title="Clear Saved Data?"
          testId="page-data-clear-confirm"
          dialog="pageDataClear"
          onCancel={() => setConfirmClear(false)}
          onSubmit={() => {
            clearPageData(doc);
            setConfirmClear(false);
          }}
        >
          <p className="t-body">
            This removes every saved key and record for{' '}
            <span data-user-text="">{title || 'Untitled Page'}</span>. You can still restore an
            earlier copy from History.
          </p>
          <div className="confirm-actions">
            <button
              type="button"
              className="btn"
              data-ui="dismiss"
              data-event="page.data.clear-cancel"
              onClick={() => setConfirmClear(false)}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn danger"
              data-ui="submit"
              data-event="page.data.clear-confirm"
              data-testid="page-data-clear-confirm-btn"
            >
              Clear Data
            </button>
          </div>
        </ConfirmDialog>
      ) : null}
    </>
  );
}
