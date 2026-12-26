import { useState } from 'react';
import { Icon } from '@peers-touch/ui';
import type { AggregatedFileChange, FileChangeTotals } from './fileChanges';
import './agent-result.css';

export interface AgentFilesChangedLabels {
  filesChanged: (count: number) => string;
  lineCounts: string;
  partialCounts: string;
  openFile: string;
}

export interface AgentFilesChangedSurfaceProps {
  turnId?: string;
  files: AggregatedFileChange[];
  totals: FileChangeTotals;
  labels: AgentFilesChangedLabels;
  /** Open a file in the host workbench; the row is still keyboard/reviewable. */
  onOpenFile?: (path: string) => void;
  className?: string;
}

function Count({ value, partial, tone }: { value: number | undefined; partial: boolean; tone: 'success' | 'danger' }) {
  if (value === undefined) return <span className={`ptc-result__count is-${tone}`}>—</span>;
  return (
    <span className={`ptc-result__count is-${tone}`}>
      {partial ? '≥' : ''}{tone === 'success' ? '+' : '−'}{value}
    </span>
  );
}

/**
 * Turn-level files-changed summary promoted from the ui-system ResultView.
 * Collapsible header with aggregate +/− counts and one row per changed file.
 * Host supplies labels and the open-location action; receipts are aggregated by
 * the shared aggregateFileChanges policy.
 */
export function AgentFilesChangedSurface({
  turnId, files, totals, labels, onOpenFile, className = '',
}: AgentFilesChangedSurfaceProps) {
  const [expanded, setExpanded] = useState(true);
  if (files.length === 0) return null;

  return (
    <section
      className={`ptc-result-files${className ? ` ${className}` : ''}`}
      data-pt-agent-result-files={turnId}
      aria-label={labels.lineCounts}
    >
      <button
        type="button"
        className="ptc-result-files__head"
        aria-expanded={expanded}
        onClick={() => setExpanded(value => !value)}
      >
        <Icon iconId="file-diff" size={16} className="ptc-result-files__icon" />
        <span className="ptc-result-files__title">{labels.filesChanged(files.length)}</span>
        <span className="ptc-result-files__totals">
          <Count value={totals.added} partial={totals.partial} tone="success" />
          <Count value={totals.deleted} partial={totals.partial} tone="danger" />
        </span>
        <Icon iconId={expanded ? 'chevron-up' : 'chevron-down'} size={14} className="ptc-result-files__chevron" />
      </button>
      {expanded && (
        <ul className="ptc-result-files__list">
          {files.map(file => (
            <li key={file.path} className="ptc-result-file" data-pt-result-file={file.path}>
              <button
                type="button"
                className="ptc-result-file__row"
                title={`${labels.openFile}: ${file.path}`}
                onClick={() => onOpenFile?.(file.path)}
              >
                <span className="ptc-result-file__kind" aria-hidden="true">
                  <Icon iconId="file-diff" size={15} />
                </span>
                <span className="ptc-result-file__name">{file.name}</span>
                <span className="ptc-result-file__path">{file.path}</span>
                <span className="ptc-result-file__stats">
                  <Count value={file.added} partial={file.partial} tone="success" />
                  <Count value={file.deleted} partial={file.partial} tone="danger" />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {totals.partial && <p className="ptc-result-files__note">{labels.partialCounts}</p>}
    </section>
  );
}
