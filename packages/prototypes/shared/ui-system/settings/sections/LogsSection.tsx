import { useEffect, useRef, useState } from 'react';
import { Button, Collapsible, DataTable, Flex, ScrollArea, Switch, Tag, Text, TextField, type Tone } from '@peers-touch/ui';
import { useT } from '../../prefs';
import { SettingsSection } from '../SettingsPrimitives';

const LEVELS = ['trace', 'debug', 'info', 'warn', 'error', 'fatal'] as const;
type Level = typeof LEVELS[number];
type Entry = { id: number; time: string; level: Level; source: string; message: string; raw: string };
const TONES: Record<Level, Tone> = { trace: 'neutral', debug: 'info', info: 'success', warn: 'warning', error: 'danger', fatal: 'danger' };
function entry(index: number): Entry {
  const level = LEVELS[index % LEVELS.length];
  const time = new Date(Date.UTC(2026, 10, 17, 9, 30, index)).toISOString();
  const source = ['preview.storage', 'preview.chat', 'preview.kernel'][index % 3];
  const message = `Preview event ${index + 1}: ${['cache measured', 'message queued', 'stream ready', 'retry scheduled', 'sample request failed', 'sample process stopped'][index % 6]}`;
  return { id: index, time, level, source, message, raw: JSON.stringify({ timestamp: time, level, target: source, message }) };
}
const INITIAL_ENTRIES = Array.from({ length: 12 }, (_, index) => entry(index));
function DiagnosticMeta() {
  const { t } = useT();
  const groups = [
    { title: 'Client meta', rows: [
      ['product · flavor', 'Peers Touch · prototype'], ['version · build', '— · —'], ['commit', '—'],
      ['identifier', '—'], ['channel · env', '— · browser preview'], ['region (default)', '— (—)'], ['device id', '—'],
    ] },
    { title: 'X Config', rows: [
      ['channel', '—'], ['sequence', '—'], ['expires', '—'], ['last error', '—'], ['relay', '—'], ['station', '—'],
    ] },
  ];
  return <Collapsible title={t('logs.meta')} defaultOpen data-client-meta>
    <Text tone="secondary">{t('logs.metaHint')}</Text>
    <div className="sk-diagnostic-meta">
      {groups.map(group => <Flex key={group.title} gap={4}>
        <Text strong>{group.title}</Text>
        {group.rows.map(([label, value]) => <Flex key={label} direction="row" justify="space-between" gap={8}>
          <Text tone="secondary">{label}</Text><Text>{value}</Text>
        </Flex>)}
      </Flex>)}
    </div>
  </Collapsible>;
}
export function LogsSection() {
  const { t } = useT();
  const [entries, setEntries] = useState(INITIAL_ENTRIES);
  const [levels, setLevels] = useState<Set<Level>>(() => new Set(LEVELS));
  const [query, setQuery] = useState('');
  const [paused, setPaused] = useState(false);
  const [follow, setFollow] = useState(true);
  const [refreshCount, setRefreshCount] = useState(0);
  const cursor = useRef(12);
  const viewport = useRef<HTMLDivElement>(null);
  const visible = entries.filter(row => levels.has(row.level) && row.raw.toLowerCase().includes(query.trim().toLowerCase()));
  useEffect(() => {
    if (paused) return;
    const timer = window.setInterval(() => {
      const next = entry(cursor.current++);
      setEntries(previous => [...previous, next].slice(-200));
    }, 2000);
    return () => window.clearInterval(timer);
  }, [paused]);
  useEffect(() => {
    if (follow && !paused && viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight;
  }, [entries, query, follow, paused]);
  const exportVisible = () => {
    const url = URL.createObjectURL(new Blob([visible.map(row => row.raw).join('\n') + '\n'], { type: 'text/plain' }));
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = `peers-touch-preview-${Date.now()}.log`; anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  };
  return <SettingsSection title={t('logs.title')} showHeading={false} subtitle={t('logs.preview')}
    extra={<Flex direction="row" gap={4} wrap="wrap">
      <Button actionId="logs.pause" density="compact" emphasis="quiet" label={t(paused ? 'logs.resume' : 'logs.pause')} onActivate={() => setPaused(!paused)} />
      <Button actionId="logs.refresh" density="compact" emphasis="quiet" label={t('advanced.refresh')} onActivate={() => {
        cursor.current = 12; setEntries(INITIAL_ENTRIES); setRefreshCount(value => value + 1);
      }} />
      <Button actionId="logs.export" density="compact" emphasis="quiet" label={t('logs.export')} onActivate={exportVisible} />
      <Button actionId="logs.clear" density="compact" emphasis="quiet" tone="danger" label={t('logs.clearView')} onActivate={() => setEntries([])} />
    </Flex>}
    footer={<Flex direction="row" align="center" justify="space-between" gap={8} wrap="wrap">
      <Text data-log-count>{t('logs.count', { filtered: visible.length, total: entries.length })}</Text>
      <Flex direction="row" align="center" gap={8}><Text>{t('logs.follow')}</Text>
        <Switch checked={follow} aria-label={t('logs.follow')} onCheckedChange={setFollow} />
      </Flex>
    </Flex>}>
    <DiagnosticMeta />
    <Flex direction="row" align="center" gap={6} wrap="wrap" data-log-filters>
      {LEVELS.map(level => <Button key={level} actionId={`logs.level-${level}`} density="compact"
        emphasis={levels.has(level) ? 'secondary' : 'quiet'} label={level.toUpperCase()} aria-pressed={levels.has(level)}
        data-log-level={level} onActivate={() => setLevels(previous => {
          const next = new Set(previous); if (next.has(level)) next.delete(level); else next.add(level); return next;
        })} />)}
      <Button actionId="logs.only-warnings" density="compact" emphasis="quiet" label={t('logs.onlyWarnings')} onActivate={() => setLevels(new Set(['warn', 'error', 'fatal']))} />
      <TextField appearance="search" density="compact" aria-label={t('logs.filterAria')} placeholder={t('logs.filterPlaceholder')}
        clearable value={query} onValueChange={setQuery} onClear={() => setQuery('')} />
    </Flex>
    <ScrollArea ref={viewport} maxHeight={320} data-log-viewport data-log-refresh={refreshCount}>
      <DataTable rows={visible} rowKey="id" presentation="embedded" responsive="collapse" data-log-list emptyLabel={t('logs.empty')}
        rowAttributes={row => ({ 'data-log-entry': row.id, 'data-log-entry-level': row.level, 'aria-label': row.message })}
        columns={[
          { id: 'time', label: t('logs.colTime'), width: 90, compactHidden: true, renderCell: row => row.time.slice(11, 19) },
          { id: 'source', label: t('logs.colTarget'), width: 136, compactHidden: true, value: 'source' },
          { id: 'level', label: t('logs.colLevel'), width: 80, renderCell: row => <Tag tone={TONES[row.level]}>{row.level.toUpperCase()}</Tag> },
          { id: 'message', label: t('logs.colMessage'), value: 'message', compactSummary: row => `${row.time.slice(11, 19)} · ${row.source}` },
        ]} />
    </ScrollArea>
  </SettingsSection>;
}
