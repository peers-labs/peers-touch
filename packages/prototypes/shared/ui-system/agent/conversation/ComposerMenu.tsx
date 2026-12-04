import { useState, type ReactNode } from 'react';
import { ComposerResourceControls, ComposerResourcePicker,
  type ComposerPluginFamily, type ComposerResourceItem, type ComposerResourceView } from '@peers-touch/ui';
import { makeTranslate, usePrefs } from '../../prefs';
import enChat from '../../../../../locales/en/chat.json';
import zhChat from '../../../../../locales/zh-CN/chat.json';
import { EXTENSION_CATALOG } from '../profile/profile-data';
import { ExtensionPickerDialog } from '../profile/ExtensionPickerDialog';
import type { CatalogEntry, ExtensionRecord } from '../profile/types';
import { CONNECTOR_RESOURCES, RESOURCE_ROOTS, RESOURCE_TREES, type ResourceNode, type ResourceReference } from './composer-data';
import { draftId } from './composer-state';
import type { AttachmentView } from './types';

/** Only sample data and actions live here; shared presentation owns the controls. */
export function ComposerMenu({ resources, extensions, extensionIds, artifacts, recent, onResourcesChange,
  onExtensionsChange, onExtensionIdsChange, onAttach, onFilesPicked, onPickRecent, onManageExtensions, targetControl }: {
  resources: ResourceReference[];
  extensions: readonly ExtensionRecord[];
  extensionIds: readonly string[];
  artifacts: readonly AttachmentView[];
  recent: readonly ComposerResourceItem[];
  onResourcesChange: (items: ResourceReference[]) => void;
  onExtensionsChange: (items: ExtensionRecord[]) => void;
  onExtensionIdsChange: (ids: string[]) => void;
  onAttach: (attachments: AttachmentView[]) => void;
  onFilesPicked: (files: File[]) => void;
  onPickRecent: (id: string) => void;
  onManageExtensions: () => void;
  targetControl: ReactNode;
}) {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const copy = prefs.locale === 'zh-CN' ? zhChat : enChat;
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<ComposerResourceView>('root');
  const [familyId, setFamilyId] = useState('general');
  const [query, setQuery] = useState('');
  const [binding, setBinding] = useState<CatalogEntry | 'catalog' | null>(null);
  const [picker, setPicker] = useState<{ sourceId: string; title: string } | null>(null);
  const [rootId, setRootId] = useState<string>(RESOURCE_ROOTS[0].id);
  const [path, setPath] = useState<ResourceNode[]>([]);
  const [extraRoots, setExtraRoots] = useState<ComposerResourceItem[]>([]);
  const [selected, setSelected] = useState<ResourceReference[]>([]);
  const close = () => { setOpen(false); setView('root'); setQuery(''); };
  const resourceCopy = (key: keyof typeof zhChat) => copy[key];
  const openPicker = (sourceId: string, title: string) => {
    close(); setPath([]); setQuery(''); setSelected(structuredClone(resources)); setPicker({ sourceId, title });
  };
  const toggleExtension = (id: string) => onExtensionIdsChange(extensionIds.includes(id)
    ? extensionIds.filter(item => item !== id) : [...extensionIds, id]);
  const bind = (entry: CatalogEntry) => {
    onExtensionsChange([...extensions.filter(item => item.capabilityId !== entry.capabilityId), { ...entry, enabled: true }]);
    if (!extensionIds.includes(entry.capabilityId)) onExtensionIdsChange([...extensionIds, entry.capabilityId]);
    setBinding(null);
  };
  const connectorFamilyMeta: Omit<ComposerPluginFamily, 'actions'>[] = [
    { id: 'lark', label: resourceCopy('chat.input.resource.lark'), iconId: 'plug' },
    { id: 'github', label: 'GitHub', iconId: 'github' },
  ];
  const connectorFamilies: ComposerPluginFamily[] = connectorFamilyMeta.map(family => {
    const entry = EXTENSION_CATALOG.find(item => item.familyId === family.id)!;
    const connected = extensions.some(item => item.capabilityId === entry.capabilityId && item.enabled);
    const firstLabel = resourceCopy(family.id === 'lark' ? 'chat.input.resource.documents' : 'chat.input.resource.repositories');
    const secondLabel = resourceCopy(family.id === 'lark' ? 'chat.input.resource.contacts' : 'chat.input.resource.issues');
    return { ...family,
      detail: connected ? resourceCopy('chat.input.resource.connected') : resourceCopy('chat.input.resource.notConnected'),
      actions: [
        { id: `${family.id}.resources`, label: firstLabel, iconId: 'file' as const,
          unavailableReason: connected ? undefined : resourceCopy('chat.input.resource.connectionRequired'),
          onActivate: () => openPicker(family.id, firstLabel) },
        { id: `${family.id}.secondary`, label: secondLabel, iconId: family.id === 'lark' ? 'users' as const : 'git-branch' as const,
          unavailableReason: connected ? undefined : resourceCopy('chat.input.resource.connectionRequired'),
          onActivate: () => openPicker(family.id === 'lark' ? 'lark-contacts' : 'github-issues', secondLabel) },
        { id: `${family.id}.connect`, label: resourceCopy(connected ? 'chat.input.resource.manage' : 'chat.input.resource.connect'),
          iconId: 'plug' as const, onActivate: () => { close(); connected ? onManageExtensions() : setBinding(entry); } },
      ] };
  });
  const capabilityFamily = (id: string, label: string, iconId: ComposerPluginFamily['iconId'],
    entries: readonly ExtensionRecord[]): ComposerPluginFamily => ({
    id, label, iconId, actions: [
      ...entries.map(item => ({ id: item.capabilityId, label: item.name, iconId,
        selected: extensionIds.includes(item.capabilityId), onActivate: () => toggleExtension(item.capabilityId),
        unavailableReason: item.enabled ? undefined : t('agent.context.extensionDisabled') })),
      { id: `${id}.bind`, label: resourceCopy('chat.input.resource.bind'), iconId: 'plus',
        onActivate: () => { close(); setBinding('catalog'); } },
    ],
  });
  const families: ComposerPluginFamily[] = [
    { id: 'general', label: resourceCopy('chat.input.resource.general'), iconId: 'layers', actions: [
      { id: 'file-search', label: resourceCopy('chat.input.resource.files'), iconId: 'folder',
        onActivate: () => openPicker('local', resourceCopy('chat.input.resource.picker')) },
      { id: 'attachment', label: resourceCopy('chat.input.resource.upload'), iconId: 'paperclip', onActivate: () => {} },
      { id: 'bind', label: resourceCopy('chat.input.resource.bind'), iconId: 'plug',
        onActivate: () => { close(); setBinding('catalog'); } },
      { id: 'artifacts', label: resourceCopy('chat.input.resource.artifacts'), iconId: 'file',
        onActivate: () => setView('files') },
      { id: 'recent', label: copy['chat.input.addMenu.recent'], iconId: 'history', onActivate: () => setView('history') },
    ] },
    capabilityFamily('skills', resourceCopy('chat.input.resource.skills'), 'book-open', extensions.filter(item => item.kind === 'skill')),
    ...connectorFamilies,
    ...(extensions.some(item => item.kind === 'mcp' && !item.familyId) ? [
      capabilityFamily('plugins', resourceCopy('chat.input.resource.plugins'), 'plug', extensions.filter(item => item.kind === 'mcp' && !item.familyId)),
    ] : []),
  ];
  const roots = [...RESOURCE_ROOTS.map(item => ({ id: item.id, label: item.label, detail: item.detail })), ...extraRoots];
  const local = picker?.sourceId === 'local';
  const sourceId = local ? rootId : picker?.sourceId ?? '';
  const nodes = local ? path.at(-1)?.children ?? RESOURCE_TREES[rootId] ?? [] : CONNECTOR_RESOURCES[sourceId] ?? [];
  const toReference = (node: ResourceNode): ResourceReference => ({
    id: `${sourceId}:${node.id}`, sourceId, name: node.name, kind: node.kind,
    detail: local ? `${roots.find(root => root.id === rootId)?.label}/${node.id}` : `${picker?.title} · ${node.name}`,
  });
  const toggle = (reference: ResourceReference) => setSelected(previous => previous.some(item => item.id === reference.id)
    ? previous.filter(item => item.id !== reference.id) : [...previous, reference]);
  return <ComposerResourceControls open={open} view={view} families={families} familyId={familyId} onFamilyChange={setFamilyId}
      showAttachmentButton={false} onFilesPicked={onFilesPicked}
      onOpenChange={value => value ? setOpen(true) : close()} onViewChange={setView}
      onPickAttachment={() => {}} fileQuery={query} onFileQueryChange={setQuery} fileState="ready"
      files={artifacts.filter(item => `${item.name} ${item.path ?? ''}`.includes(query))
        .map(item => ({ id: item.id, label: item.name, detail: item.path }))}
      onPickFile={id => { const item = artifacts.find(item => item.id === id); if (item) onAttach([item]); close(); }}
      recent={recent} onPickRecent={id => { onPickRecent(id); close(); }}
      labels={{
        add: copy['chat.input.addMenu.label'], attachment: resourceCopy('chat.input.resource.upload'),
        files: resourceCopy('chat.input.resource.artifacts'), recent: copy['chat.input.addMenu.recent'],
        back: copy['chat.input.addMenu.back'], search: copy['chat.input.addMenu.fileSearchPlaceholder'],
        loading: copy['chat.workbench.file.loading'], unavailable: copy['chat.input.addMenu.fileSearchUnavailable'],
        filesEmpty: copy['chat.input.addMenu.fileSearchEmpty'], recentEmpty: copy['chat.input.addMenu.recentEmpty'],
        more: copy['chat.input.addMenu.moreResults'], continue: copy['chat.input.addMenu.continueSearch'],
      }}
    picker={picker && <ComposerResourcePicker open onClose={() => setPicker(null)} roots={local ? roots : []} targetControl={targetControl}
      rootId={rootId} onRootChange={id => { setRootId(id); setPath([]); setQuery(''); }}
      breadcrumbs={local ? [{ id: '', label: roots.find(root => root.id === rootId)?.label ?? '' },
        ...path.map(node => ({ id: node.id, label: node.name }))] : []}
      onNavigate={id => { setPath(id ? path.slice(0, path.findIndex(node => node.id === id) + 1) : []); setQuery(''); }}
      query={query} onQueryChange={setQuery}
      items={nodes.filter(node => node.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()))
        .map(node => ({ id: node.id, label: node.name, kind: node.kind, selected: selected.some(item => item.id === toReference(node).id) }))}
      onBrowse={id => { const node = nodes.find(node => node.id === id); if (node) setPath([...path, node]); setQuery(''); }}
      onToggle={id => { const node = nodes.find(node => node.id === id); if (node) toggle(toReference(node)); }}
      onUseDirectory={local ? () => toggle(path.length ? toReference(path.at(-1)!) : {
        id: `${rootId}:root`, sourceId: rootId, name: roots.find(root => root.id === rootId)!.label,
        detail: roots.find(root => root.id === rootId)!.detail ?? '', kind: 'directory',
      }) : undefined}
      onAddRoot={local ? value => {
        const id = `resource-${draftId()}`;
        setExtraRoots(previous => [...previous, { id, label: value.split('/').filter(Boolean).at(-1) ?? value, detail: value }]);
        setRootId(id); setPath([]);
      } : undefined}
      selectedCount={selected.length} onConfirm={() => { onResourcesChange(selected); setPicker(null); }}
      labels={{ title: picker.title, roots: resourceCopy('chat.input.resource.roots'),
        search: resourceCopy('chat.input.resource.search'), empty: resourceCopy('chat.input.resource.empty'),
        browse: resourceCopy('chat.input.resource.browse'), select: resourceCopy('chat.input.resource.select'),
        addRoot: resourceCopy('chat.input.resource.addRoot'), rootPath: resourceCopy('chat.input.resource.rootPath'),
        currentDirectory: resourceCopy('chat.input.resource.currentDirectory'), confirm: resourceCopy('chat.input.resource.selected'),
        cancel: t('agent.common.cancel'), selectedCount: count => resourceCopy('chat.input.resource.selectedCount').replace('{count}', String(count)) }} />}
    binding={binding && <ExtensionPickerDialog kind={binding === 'catalog' ? 'mcp' : binding.kind}
      catalog={binding === 'catalog' ? EXTENSION_CATALOG.filter(item => !extensions.some(ext => ext.capabilityId === item.capabilityId)) : [binding]}
      onBind={bind} onClose={() => setBinding(null)} />} />;
}
