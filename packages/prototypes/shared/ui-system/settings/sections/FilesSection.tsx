import { useState } from 'react';
import { Archive, File, FileText, Film, Image, Music } from 'lucide-react';
import { Button, DataTable, Dialog, Flex, Pagination, Select, Switch, Tag, Text, TextField } from '@peers-touch/ui';
import { useT } from '../../prefs';
import { SettingsSection } from '../SettingsPrimitives';
import { FileDetailsDialog } from './FileDetailsDialog';
import { FILE_CATEGORIES, fileCategory, formatFileBytes, useFilePreview, type FileCategory, type PreviewFile } from './file-preview';
import { FILE_CONTEXTS, fileContextKey, fileContextLabel, fileContextName, matchesFileContext } from './file-context';

const PAGE_SIZE = 25;
const CATEGORY_ICON = { document: FileText, image: Image, video: Film, audio: Music, archive: Archive, other: File };
export function FilesSection() {
  const { t } = useT();
  const { files, setFiles, storageUnavailable } = useFilePreview();
  const [nameQuery, setNameQuery] = useState('');
  const [category, setCategory] = useState<'all' | FileCategory>('all');
  const [context, setContext] = useState('all');
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [page, setPage] = useState(1);
  const [editor, setEditor] = useState<PreviewFile | 'upload' | null>(null);
  const [deleting, setDeleting] = useState<PreviewFile | null>(null);
  const [notice, setNotice] = useState('');
  const visible = files.filter(file => (includeDeleted || !file.deleted) && (category === 'all' || fileCategory(file) === category)
    && file.name.toLocaleLowerCase().includes(nameQuery.trim().toLocaleLowerCase()) && matchesFileContext(file.contexts, context));
  const filtered = !!nameQuery || category !== 'all' || context !== 'all';
  const safePage = Math.min(page, Math.max(1, Math.ceil(visible.length / PAGE_SIZE)));
  const save = (next: PreviewFile) => {
    setFiles(previous => previous.some(file => file.id === next.id) ? previous.map(file => file.id === next.id ? next : file) : [next, ...previous]);
    setNotice(t(editor === 'upload' ? 'files.uploaded' : 'files.saved')); setEditor(null); setPage(1);
  };
  return <>
    <SettingsSection title={t('myfiles.title')} showHeading={false} subtitle={t('fileBrowser.preview')}
      extra={<Flex direction="row" gap={8}>
        <Button actionId="files.refresh" density="compact" emphasis="quiet" label={t('advanced.refresh')}
          onActivate={() => setNotice(t('advanced.updated', { time: new Date().toLocaleTimeString() }))} />
        <Button actionId="files.upload" density="compact" label={t('myfiles.upload')} onActivate={() => setEditor('upload')} />
      </Flex>}
      toolbar={<Flex gap={8}>
        <div className="sk-file-filters" data-files-filters>
          <TextField density="compact" appearance="search" clearable aria-label={t('fileBrowser.nameSearch')} placeholder={t('fileBrowser.nameSearch')}
            value={nameQuery} data-files-name-filter onClear={() => { setNameQuery(''); setPage(1); }}
            onValueChange={value => { setNameQuery(value); setPage(1); }} />
          <Select<'all' | FileCategory> density="compact" appearance="ghost" label={t('fileBrowser.category')} value={category} data-files-category-filter
            options={[{ value: 'all', label: t('fileBrowser.allCategories') }, ...FILE_CATEGORIES.map(value => ({ value, label: t(`fileBrowser.category.${value}`) }))]}
            onValueChange={value => { if (!Array.isArray(value)) { setCategory(value ?? 'all'); setPage(1); } }} />
          <Select density="compact" appearance="ghost" label={t('fileBrowser.context')} value={context} searchable data-files-context-filter
            options={[
              { value: 'all', label: t('fileBrowser.allContexts') },
              { value: 'kind:group', label: t('fileBrowser.allGroups') },
              { value: 'kind:user', label: t('fileBrowser.allUsers') },
              { value: 'kind:post', label: t('fileBrowser.allPosts') },
              ...FILE_CONTEXTS.map(item => ({
                value: fileContextKey(item), label: fileContextName(item, t),
                searchText: `${t(`fileBrowser.context.${item.kind}`)} ${fileContextName(item, t)}`,
                groupLabel: t(`fileBrowser.context.${item.kind}`),
                attributes: { 'data-file-context-option': fileContextKey(item), title: fileContextLabel(item, t) },
              })),
            ]}
            onValueChange={value => { if (!Array.isArray(value)) { setContext(value ?? 'all'); setPage(1); } }} />
        </div>
        <Flex direction="row" align="center" gap={8} wrap="wrap">
          <Flex direction="row" align="center" gap={8}>
            <Switch checked={includeDeleted} aria-label={t('myfiles.includeDeleted')} data-files-include-deleted
              onCheckedChange={value => { setIncludeDeleted(value); setPage(1); }} /><Text>{t('myfiles.includeDeleted')}</Text>
          </Flex>
          {filtered && <Button actionId="files.clear-filters" density="compact" emphasis="quiet" label={t('fileBrowser.clearFilters')}
            onActivate={() => { setNameQuery(''); setCategory('all'); setContext('all'); setPage(1); }} />}
        </Flex>
      </Flex>}
      footer={<Flex direction="row" align="center" justify="space-between" gap={8} wrap="wrap">
        <Text>{t('files.total', { count: visible.length })}</Text>
        {visible.length > PAGE_SIZE && <Pagination page={safePage} pageSize={PAGE_SIZE} total={visible.length} onPageChange={setPage} />}
        {notice && <Text role="status">{notice}</Text>}
        {storageUnavailable && <Text role="status" tone="warning">{t('advanced.storageUnavailable')}</Text>}
      </Flex>}>
      <DataTable rows={visible.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)} rowKey="id" presentation="embedded"
        responsive="collapse" data-files-list emptyLabel={t('myfiles.empty')}
        rowAttributes={file => ({ 'data-file-id': file.id, 'data-file-state': file.deleted ? 'deleted' : 'live', 'data-file-category': fileCategory(file), 'aria-label': file.name })}
        columns={[
          { id: 'name', label: t('myfiles.columnName'), renderCell: file => {
            const Icon = CATEGORY_ICON[fileCategory(file)];
            return <Flex direction="row" gap={8} align="center"><Icon size={16} aria-hidden />
              <Text strong>{file.name}</Text>{file.deleted && <Tag>{t('myfiles.state.deleted')}</Tag>}</Flex>;
          }, compactSummary: file => `${t(`fileBrowser.category.${fileCategory(file)}`)} · ${file.contexts.map(item => fileContextLabel(item, t)).join(' / ')} · ${formatFileBytes(file.bytes)} · ${file.updatedAt.slice(0, 10)}` },
          { id: 'category', label: t('fileBrowser.category'), width: 76, compactHidden: true, renderCell: file => t(`fileBrowser.category.${fileCategory(file)}`) },
          { id: 'context', label: t('fileBrowser.context'), width: 210, compactHidden: true,
            renderCell: file => <Flex gap={4}>{file.contexts.map(item => <Text key={fileContextKey(item)} title={fileContextLabel(item, t)} truncate>{fileContextLabel(item, t)}</Text>)}</Flex> },
          { id: 'size', label: t('myfiles.columnSize'), width: 80, compactHidden: true, renderCell: file => formatFileBytes(file.bytes) },
          { id: 'updated', label: t('files.updated'), width: 108, compactHidden: true, renderCell: file => file.updatedAt.slice(0, 10) },
          { id: 'actions', label: t('common.actions'), width: 118, renderCell: file => file.deleted
            ? <Button actionId={`files.restore-${file.id}`} density="compact" emphasis="quiet" label={t('myfiles.restore')}
              onActivate={() => { setFiles(previous => previous.map(row => row.id === file.id ? { ...row, deleted: false, updatedAt: new Date().toISOString() } : row)); setNotice(t('files.restored')); }} />
            : <Flex direction="row" gap={4} wrap="wrap">
              <Button actionId={`files.edit-${file.id}`} density="compact" emphasis="quiet" label={t('files.edit')} onActivate={() => setEditor(file)} />
              <Button actionId={`files.delete-${file.id}`} density="compact" emphasis="quiet" tone="danger" label={t('myfiles.delete')} onActivate={() => setDeleting(file)} />
            </Flex> },
        ]} />
    </SettingsSection>
    {editor && <FileDetailsDialog key={editor === 'upload' ? 'upload' : editor.id} file={editor === 'upload' ? null : editor} onDismiss={() => setEditor(null)} onSave={save} />}
    <Dialog open={!!deleting} width={460} title={t('myfiles.delete')} closeLabel={t('common.close')} onDismiss={() => setDeleting(null)}
      footer={<>
        <Button actionId="files.delete-cancel" emphasis="quiet" label={t('common.cancel')} onActivate={() => setDeleting(null)} />
        <Button actionId="files.delete-confirm" emphasis="primary" tone="danger" label={t('myfiles.delete')} onActivate={() => {
          setFiles(previous => previous.map(file => file.id === deleting?.id ? { ...file, deleted: true, updatedAt: new Date().toISOString() } : file));
          setDeleting(null); setNotice(t('files.deleted'));
        }} />
      </>}>
      <Text>{t('files.deleteConfirm', { name: deleting?.name ?? '' })}</Text>
    </Dialog>
  </>;
}
