/** ChatStorageSettings behavior, scoped to an explicit in-memory preview. */
import { useEffect, useRef, useState } from 'react';
import { Button, Checkbox, DataTable, Dialog, Flex, Segmented, Tag, Text, TextField } from '@peers-touch/ui';
import { useT, type StringKey } from '../../prefs';
import { SettingsRow, SettingsSection } from '../SettingsPrimitives';

type Usage = { id: string; name: string; message: number; media: number; recent: string };
const INITIAL_USAGE: Usage[] = [
  { id: 'chat-garden', name: '社区花园', message: 24, media: 148, recent: '2026-11-17 09:30' },
  { id: 'chat-library', name: '共享书架', message: 12, media: 54, recent: '2026-11-16 18:40' },
  { id: 'chat-design', name: '产品设计讨论', message: 8, media: 36, recent: '2026-11-15 12:00' },
];
type BatchResult = { count: number; released: number; failed: string[] };
const size = (mb: number) => `${mb} MB`;
function restorePreview() {
  try {
    const stored = JSON.parse(sessionStorage.getItem('pt-preview-storage-v1') ?? 'null') as {
      usage: Usage[]; cache: number; retention: string;
    } | null;
    if (stored && Array.isArray(stored.usage) && stored.usage.every(row => typeof row.id === 'string'
      && typeof row.name === 'string' && Number.isFinite(row.message) && Number.isFinite(row.media)
      && typeof row.recent === 'string') && Number.isFinite(stored.cache)
      && ['forever', 'year', 'days90', 'days30'].includes(stored.retention)) return stored;
  } catch { /* Use the local fixture if browser storage is unavailable. */ }
  return { usage: INITIAL_USAGE, cache: 40, retention: 'forever' };
}

export function DataStorageSection() {
  const { t } = useT();
  const [initial] = useState(restorePreview);
  const [usage, setUsage] = useState(initial.usage);
  const [cache, setCache] = useState(initial.cache);
  const [measuredAt, setMeasuredAt] = useState(() => new Date().toLocaleTimeString());
  const [refreshing, setRefreshing] = useState(false);
  const [retention, setRetention] = useState(initial.retention);
  const [notice, setNotice] = useState('');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('size');
  const [batch, setBatch] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmation, setConfirmation] = useState<'cache' | 'batch' | null>(null);
  const [progress, setProgress] = useState<{ completed: number; total: number } | null>(null);
  const [result, setResult] = useState<BatchResult | null>(null);
  const [cacheReleased, setCacheReleased] = useState<number | null>(null);
  const [storageUnavailable, setStorageUnavailable] = useState(false);
  const busyFiles = useRef(new Set(['chat-design']));
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    try { sessionStorage.setItem('pt-preview-storage-v1', JSON.stringify({ usage, cache, retention })); setStorageUnavailable(false); }
    catch { setStorageUnavailable(true); }
  }, [usage, cache, retention]);
  const visible = usage.filter(item => `${item.name} ${item.id}`.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => sort === 'recent' ? b.recent.localeCompare(a.recent) : (b.message + b.media) - (a.message + a.media));
  const chosen = usage.filter(item => selected.has(item.id));
  const reclaim = chosen.reduce((sum, item) => sum + item.message + item.media, 0);
  const categories: { key: StringKey; value: number }[] = [
    { key: 'storage.messages', value: usage.reduce((sum, item) => sum + item.message, 0) },
    { key: 'storage.media', value: usage.reduce((sum, item) => sum + item.media, 0) },
    { key: 'storage.cache', value: cache }, { key: 'storage.system', value: 16 },
  ];
  const toggle = (id: string, checked: boolean) => setSelected(previous => {
    const next = new Set(previous);
    if (checked) next.add(id); else next.delete(id);
    return next;
  });
  const refresh = async () => {
    setRefreshing(true);
    await new Promise(resolve => window.setTimeout(resolve, 180));
    if (!alive.current) return;
    setMeasuredAt(new Date().toLocaleTimeString()); setRefreshing(false);
  };
  const clearBatch = async (ids: string[]) => {
    setConfirmation(null); setResult(null);
    const next: BatchResult = { count: 0, released: 0, failed: [] };
    setProgress({ completed: 0, total: ids.length });
    for (const [index, id] of ids.entries()) {
      await new Promise(resolve => window.setTimeout(resolve, 180));
      if (!alive.current) return;
      if (busyFiles.current.delete(id)) next.failed.push(id);
      else {
        const item = usage.find(row => row.id === id);
        next.count += 1; next.released += item ? item.message + item.media : 0;
        setUsage(previous => previous.map(row => row.id === id ? { ...row, message: 0, media: 0 } : row));
      }
      setProgress({ completed: index + 1, total: ids.length });
    }
    setResult(next); setProgress(null); setSelected(new Set(next.failed));
    setMeasuredAt(new Date().toLocaleTimeString());
  };
  return <>
    <SettingsSection title={t('data.title')} showHeading={false} subtitle={t('advanced.preview')}
      extra={<Button actionId="storage.refresh" density="compact" emphasis="quiet" label={t('advanced.refresh')}
        execution={refreshing ? 'pending' : 'idle'} onActivate={() => void refresh()} />}>
      <SettingsRow label={t('storage.total')} description={`${t('advanced.updated', { time: measuredAt })}${refreshing ? ` · ${t('advanced.loading')}` : ''}`}>
        <Text strong data-storage-total>{size(categories.reduce((sum, item) => sum + item.value, 0))}</Text>
      </SettingsRow>
      {categories.map(item => <SettingsRow key={item.key} label={t(item.key)}>
        <Text data-storage-category={item.key}>{size(item.value)}</Text>
      </SettingsRow>)}
    </SettingsSection>
    {storageUnavailable && <Text role="status" tone="warning">{t('advanced.storageUnavailable')}</Text>}
    <SettingsSection title={t('storage.retention')}>
      <SettingsRow label={t('storage.retention')} description={t('storage.retentionHint')} vertical>
        <Segmented label={t('storage.retention')} density="compact" value={retention}
          options={['forever', 'year', 'days90', 'days30'].map(value => ({ value, label: t(`storage.${value}` as StringKey) }))}
          disabled={!!progress} onValueChange={value => { if (value) { setRetention(value); setNotice(t('storage.retentionSaved')); } }} />
      </SettingsRow>
      {notice && <Text role="status">{notice}</Text>}
    </SettingsSection>
    <SettingsSection title={t('data.clearCache')}>
      <SettingsRow label={t('data.clearCache')} description={t('storage.cacheHint')}>
        <Button actionId="storage.clear-cache" density="compact" label={t('data.clearCache')}
          availability={progress ? { kind: 'disabled', reason: t('storage.progress', progress) } : undefined}
          onActivate={() => setConfirmation('cache')} />
      </SettingsRow>
      {cacheReleased !== null && <Text role="status" data-storage-cache-result>{t('storage.released', { size: size(cacheReleased) })}</Text>}
    </SettingsSection>
    <SettingsSection title={t('storage.conversations')} extra={
      <Button actionId="storage.batch" density="compact" emphasis="quiet" label={t(batch ? 'storage.done' : 'storage.batch')}
        availability={progress ? { kind: 'disabled', reason: t('storage.progress', progress) } : undefined}
        onActivate={() => { setBatch(!batch); setSelected(new Set()); setResult(null); }} />}
      toolbar={<Flex direction="row" align="center" gap={8} wrap="wrap">
        <TextField appearance="search" density="compact" aria-label={t('storage.search')} placeholder={t('storage.search')}
          value={query} onValueChange={setQuery} clearable onClear={() => setQuery('')} />
        <Segmented density="compact" label={t('storage.columnSize')} value={sort}
          options={[{ value: 'size', label: t('storage.sizeSort') }, { value: 'recent', label: t('storage.recentSort') }]}
          onValueChange={value => setSort(value ?? 'size')} />
      </Flex>}
      footer={batch && <Flex gap={10}>
        <Flex direction="row" align="center" gap={8} wrap="wrap">
          <Checkbox checked={visible.length > 0 && visible.every(item => selected.has(item.id))}
            indeterminate={visible.some(item => selected.has(item.id)) && !visible.every(item => selected.has(item.id))}
            disabled={!!progress || !visible.length} onCheckedChange={checked => {
              setSelected(previous => {
                const next = new Set(previous);
                for (const row of visible) { if (checked) next.add(row.id); else next.delete(row.id); }
                return next;
              });
            }}>{t('storage.selectAllVisible')}</Checkbox>
          <Text>{t('storage.selected', { count: chosen.length, size: size(reclaim) })}</Text>
          <Button actionId="storage.clear-selected" density="compact" tone="danger" label={t('storage.clearSelected')}
            availability={!selected.size || progress ? { kind: 'disabled', reason: progress ? t('storage.progress', progress) : t('storage.noSelection') } : undefined}
            onActivate={() => setConfirmation('batch')} />
        </Flex>
        {progress && <Text role="status">{t('storage.progress', progress)}</Text>}
        {result && <Text role="status" data-storage-batch-result>{t('storage.result', { count: result.count, size: size(result.released) })}</Text>}
        {!!result?.failed.length && <Flex gap={8}>
          <Tag tone="warning">{t('storage.partial', { count: result.failed.length })}</Tag>
          <Button actionId="storage.retry" density="compact" label={t('storage.retry')} onActivate={() => void clearBatch(result.failed)} />
        </Flex>}
      </Flex>}>
      <DataTable rows={visible} rowKey="id" presentation="embedded" responsive="collapse" data-storage-conversations
        emptyLabel={t('myfiles.empty')} rowAttributes={row => ({ 'data-storage-conversation': row.id, 'aria-label': row.name })}
        columns={[
          ...(batch ? [{ id: 'select', label: t('storage.selectAllVisible'), width: 48,
            renderCell: (row: Usage) => <Checkbox aria-label={row.name} checked={selected.has(row.id)} disabled={!!progress}
              onCheckedChange={checked => toggle(row.id, checked)} /> }] : []),
          { id: 'name', label: t('storage.columnName'), value: 'name', compactSummary: row => `${row.recent} · ${size(row.message + row.media)}` },
          { id: 'size', label: t('storage.columnSize'), width: 104, renderCell: row => size(row.message + row.media) },
          { id: 'recent', label: t('storage.columnRecent'), width: 148, compactHidden: true, value: 'recent' },
          { id: 'reclaim', label: t('storage.columnReclaim'), width: 96, compactHidden: true, renderCell: row => size(row.message + row.media) },
        ]} />
    </SettingsSection>
    <Dialog open={confirmation !== null} width={460} title={t(confirmation === 'cache' ? 'data.clearCache' : 'storage.clearSelected')}
      closeLabel={t('common.close')} onDismiss={() => setConfirmation(null)}
      footer={<>
        <Button actionId="storage.confirm-cancel" emphasis="quiet" label={t('common.cancel')} onActivate={() => setConfirmation(null)} />
        <Button actionId="storage.confirm-apply" emphasis="primary" tone="danger" label={t('common.confirm')} onActivate={() => {
          if (confirmation === 'cache') { setCacheReleased(cache); setCache(0); setMeasuredAt(new Date().toLocaleTimeString()); setConfirmation(null); }
          else void clearBatch([...selected]);
        }} />
      </>}>
      <Text>{confirmation === 'cache' ? t('storage.cacheConfirm') : t('storage.batchConfirm', { count: chosen.length, size: size(reclaim) })}</Text>
    </Dialog>
  </>;
}
