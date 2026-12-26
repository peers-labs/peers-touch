import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { aggregateFileChanges } from './fileChanges';
import { AgentFilesChangedSurface } from './AgentFilesChangedSurface';

describe('aggregateFileChanges', () => {
  it('dedupes by path and sums counts in first-seen order', () => {
    const { files, totals } = aggregateFileChanges([
      { path: '/a/b.ts', added: 3, deleted: 1 },
      { path: '/a/b.ts', added: 5, deleted: 2 },
      { path: '/c.md', added: 1 },
    ]);
    expect(files.map(f => f.path)).toEqual(['/a/b.ts', '/c.md']);
    expect(files[0]).toMatchObject({ name: 'b.ts', added: 8, deleted: 3, partial: false });
    expect(files[1].partial).toBe(true);
    expect(totals).toMatchObject({ added: 9, deleted: 3, partial: true, fileCount: 2 });
  });

  it('ignores empty paths', () => {
    expect(aggregateFileChanges([{ path: '  ', added: 1 }]).files).toHaveLength(0);
  });
});

describe('AgentFilesChangedSurface', () => {
  let host: HTMLDivElement; let root: Root;
  beforeEach(() => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); });
  afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

  const labels = {
    filesChanged: (n: number) => `${n} files changed`,
    lineCounts: 'line counts',
    partialCounts: 'partial counts',
    openFile: 'Open',
  };

  it('renders the aggregate hooks, counts and toggles collapse', () => {
    const agg = aggregateFileChanges([{ path: '/x/a.ts', added: 4, deleted: 2 }]);
    act(() => root.render(
      <AgentFilesChangedSurface turnId="t1" files={agg.files} totals={agg.totals} labels={labels} />,
    ));
    const section = host.querySelector('[data-pt-agent-result-files="t1"]')!;
    expect(section.textContent).toContain('1 files changed');
    expect(host.querySelector('[data-pt-result-file="/x/a.ts"]')).toBeTruthy();
    const head = section.querySelector('.ptc-result-files__head') as HTMLButtonElement;
    expect(head.getAttribute('aria-expanded')).toBe('true');
    act(() => head.click());
    expect(head.getAttribute('aria-expanded')).toBe('false');
    expect(host.querySelector('[data-pt-result-file]')).toBeNull();
  });

  it('returns null when there are no files', () => {
    const agg = aggregateFileChanges([]);
    act(() => root.render(<AgentFilesChangedSurface files={agg.files} totals={agg.totals} labels={labels} />));
    expect(host.querySelector('[data-pt-agent-result-files]')).toBeNull();
  });
});
