import { useState } from 'react';
import { Button, FilePickButton, Flex, Icon, IconButton, Popover, Text } from '@peers-touch/ui';
import { makeTranslate, usePrefs } from '../../prefs';
import type { ExtensionRecord } from '../profile/types';
import { SEED_FILE_TREE } from '../workbench/workbench-data';
import type { FileNode } from '../workbench/types';
import { SLASH_COMMANDS } from './conversation-data';
import { draftId } from './composer-state';
import { ChoiceLabel, ChoiceMark } from './ComposerChoice';
import type { AttachmentView } from './types';

type Category = 'files' | 'artifacts' | 'commands' | 'plugins' | 'skills' | 'documents' | 'contacts';
const GROUPS: readonly (readonly Category[])[] = [
  ['files', 'artifacts'], ['commands', 'plugins', 'skills'], ['documents', 'contacts'],
];
const ICONS = {
  files: 'folder', artifacts: 'file-text', commands: 'terminal', plugins: 'puzzle',
  skills: 'sparkles', documents: 'file-text', contacts: 'users',
} as const;
const filesIn = (nodes: readonly FileNode[]): FileNode[] => nodes.flatMap(node =>
  node.isDir ? filesIn(node.children ?? []) : node.status === 'D' ? [] : [node]);
const FILES = filesIn(SEED_FILE_TREE);

/** One lazy context picker. Unwired sources explain their prerequisite when opened. */
export function ComposerMenu({ workspaceId, extensions, selectedIds, artifacts, onAttach, onCommand, onToggleExtension }: {
  workspaceId: string;
  extensions: readonly ExtensionRecord[];
  selectedIds: string[];
  artifacts: AttachmentView[];
  onAttach: (attachments: AttachmentView[]) => void;
  onCommand: (command: string) => void;
  onToggleExtension: (id: string) => void;
}) {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<Category | null>(null);
  const close = () => { setOpen(false); setCategory(null); };
  const attach = (attachment: AttachmentView) => { onAttach([attachment]); close(); };
  const skills = extensions.filter(item => item.kind === 'skill');
  return (
    <Popover label={t('agent.context.add')} placement="top" open={open}
      onOpenChange={value => { setOpen(value); if (!value) setCategory(null); }}
      content={(
        <div className="pa-context-menu">
          {category ? (
            <>
              <Flex direction="row" align="center" gap={4}>
                <IconButton actionId="context.back" iconId="arrow-left" density="compact" emphasis="quiet"
                  label={t('agent.context.back')} onActivate={() => setCategory(null)} />
                <Text strong>{t(`agent.context.${category}`)}</Text>
              </Flex>
              {category === 'files' && (
                workspaceId === 'workspace-local' ? <>
                  <Text tone="muted">{t('agent.context.filesHint')}</Text>
                  {FILES.map(file => (
                    <Button key={file.path} actionId={`context.file.${file.path}`} emphasis="quiet"
                      fullWidth contentAlign="start" leading={<Icon iconId="file-text" size={14} />}
                      onActivate={() => attach({
                        id: `workspace:${workspaceId}:${file.path}`, name: file.name, kind: 'file',
                        sizeLabel: t('agent.context.reference'), source: 'workspace', path: file.path,
                      })}><ChoiceLabel label={file.name} description={file.path} /></Button>
                  ))}
                </> : <Text tone="secondary">{t('agent.context.sandboxEmpty')}</Text>
              )}
              {category === 'artifacts' && (artifacts.length
                ? artifacts.map(item => (
                  <Button key={item.id} actionId={`context.artifact.${item.id}`} emphasis="quiet"
                    fullWidth contentAlign="start" onActivate={() => attach(item)}>
                    <ChoiceLabel label={item.name} description={item.path} />
                  </Button>
                ))
                : <Text tone="secondary">{t('agent.context.artifactsEmpty')}</Text>)}
              {category === 'commands' && SLASH_COMMANDS.map(command => (
                <Button key={command.id} actionId={`context.command.${command.id}`} emphasis="quiet"
                  fullWidth contentAlign="start"
                  onActivate={() => { onCommand(command.label); close(); }}>
                  <ChoiceLabel label={command.label} description={command.hint} />
                </Button>
              ))}
              {category === 'skills' && (skills.length ? skills.map(item => (
                <Button key={item.capabilityId} actionId={`context.skill.${item.capabilityId}`}
                  emphasis="quiet" fullWidth contentAlign="start" aria-label={item.name}
                  leading={<ChoiceMark selected={selectedIds.includes(item.capabilityId)} />}
                  availability={item.enabled ? undefined
                    : { kind: 'disabled', reason: t('agent.context.extensionDisabled') }}
                  onActivate={() => onToggleExtension(item.capabilityId)}>
                  <ChoiceLabel label={item.name} />
                </Button>
              )) : <Text tone="secondary">{t('agent.context.skillsEmpty')}</Text>)}
              {category === 'plugins' && <Text tone="secondary">{t('agent.context.pluginsNext')}</Text>}
              {category === 'documents' && <Text tone="secondary">{t('agent.context.documentsNext')}</Text>}
              {category === 'contacts' && <Text tone="secondary">{t('agent.context.contactsNext')}</Text>}
            </>
          ) : (
            <>
              <FilePickButton actionId="composer.attach" fullWidth emphasis="quiet" contentAlign="start"
                aria-label={t('agent.context.upload')} multiple
                onFiles={files => {
                  onAttach(files.map(file => ({
                    id: draftId(), name: file.name, source: 'upload',
                    kind: file.type.startsWith('image/') ? 'image' : 'file',
                    sizeLabel: `${Math.max(1, Math.round(file.size / 1024))} KB`,
                  })));
                  close();
                }}>
                <Flex direction="row" align="center" gap={8} className="pa-context-menu__entry">
                  <Icon iconId="paperclip" size={16} /><Text>{t('agent.context.upload')}</Text>
                </Flex>
              </FilePickButton>
              {GROUPS.map((group, index) => (
                <div key={index} className="pa-context-menu__group">
                  {group.map(item => (
                    <Button key={item} actionId={`context.open.${item}`}
                      emphasis="quiet" fullWidth contentAlign="start" aria-label={t(`agent.context.${item}`)}
                      onActivate={() => setCategory(item)}>
                      <Flex direction="row" align="center" gap={8} className="pa-context-menu__entry">
                        <Icon iconId={ICONS[item]} size={16} />
                        <Text>{t(`agent.context.${item}`)}</Text>
                        <span className="pa-composer__footer-spacer" />
                        <Icon iconId="chevron-right" size={14} />
                      </Flex>
                    </Button>
                  ))}
                </div>
              ))}
            </>
          )}
        </div>
      )}>
      <IconButton actionId="composer.add" iconId="plus" label={t('agent.context.add')}
        iconSize={16} emphasis="quiet" density="compact" data-pt-composer-add />
    </Popover>
  );
}
