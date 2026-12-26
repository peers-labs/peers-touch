/**
 * AgentProfile — the embedded Profile builder, peers-ui only.
 *
 * Parity with production AgentProfilePage › ProfileEditor:
 *  - one compact identity grid: Back and avatar share the 64px left center
 *    axis; name and description share the right content track;
 *  - one persisted identity value projected as initial | emoji | image;
 *  - two sections: Identity (SOUL.md / AGENTS.md) and Extensions (bound
 *    Skills/MCP). Profile owns no model configuration and no task surface.
 * The roster stays mounted by the parent; this surface never mounts Topic
 * history.
 */
import { useRef, useState } from 'react';
import {
  AgentAvatar, Button, EmojiArtwork, Flex, IconButton, ScrollArea,
  TextArea, TextField,
} from '@peers-touch/ui';
import { makeTranslate, usePrefs } from '../../prefs';
import type { AgentRecord, AvatarMode } from '../types';
import type { AvatarChoice, ExtensionRecord, ProfileDocuments } from './types';
import { AvatarPickerDialog } from './AvatarPickerDialog';
import { IdentitySection } from './IdentitySection';
import { ExtensionsSection } from './ExtensionsSection';
import { AgentProfileNavigationSurface } from './AgentProfileNavigationSurface';
import type { AgentProfileSection } from '@peers-touch/ui-composite/agent';

const TITLE_LIMIT = 30;
const DESCRIPTION_LIMIT = 120;

function limitIdentityText(value: string, limit: number): string {
  const text = value.slice(0, limit);
  return /[\uD800-\uDBFF]$/.test(text) ? text.slice(0, -1) : text;
}

interface AgentProfileProps {
  agent: AgentRecord;
  extensions: ExtensionRecord[];
  onExtensionsChange: (extensions: ExtensionRecord[]) => void;
  onBack: () => void;
  onIdentityChange: (patch: Partial<Pick<AgentRecord, 'name' | 'description' | 'avatarMode' | 'avatarValue'>>) => void;
  documents: ProfileDocuments;
  onDocumentsChange: (documents: ProfileDocuments) => void;
  onCreate?: () => void;
  /** Deep-link target tab; defaults to identity. */
  initialSection?: AgentProfileSection;
}

export function AgentProfile({
  agent, extensions, documents, onDocumentsChange, onExtensionsChange, onBack, onIdentityChange, onCreate, initialSection = 'identity',
}: AgentProfileProps) {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const [section, setSection] = useState<AgentProfileSection>(initialSection);
  const [title, setTitle] = useState(agent.name);
  const [description, setDescription] = useState(agent.description);
  const [avatarPickerOpen, setAvatarPickerOpen] = useState(false);
  const composing = useRef({ title: false, description: false });

  const changeTitle = (value: string) => {
    const next = composing.current.title ? value : limitIdentityText(value, TITLE_LIMIT);
    setTitle(next);
    if (onCreate) onIdentityChange({ name: next });
  };
  const changeDescription = (value: string) => {
    const next = composing.current.description ? value : limitIdentityText(value, DESCRIPTION_LIMIT);
    setDescription(next);
    if (onCreate) onIdentityChange({ description: next });
  };

  const commitTitle = () => {
    const value = title.trim();
    if (value.length > TITLE_LIMIT || composing.current.title) return;
    if (value && value !== agent.name) onIdentityChange({ name: value });
    else setTitle(agent.name);
  };

  const commitDescription = () => {
    if (description.length > DESCRIPTION_LIMIT || composing.current.description) return;
    if (description.trim() !== agent.description) {
      onIdentityChange({ description: description.trim() });
    }
  };

  const changeAvatar = (choice: AvatarChoice) => {
    onIdentityChange({ avatarMode: choice.mode, avatarValue: choice.value });
  };

  return (
    <ScrollArea className="pa-profile" data-pt-agent-profile={agent.id} data-pt-agent-profile-create={!!onCreate || undefined}>
      <Flex direction="column" gap={12} className="pa-profile__content">
        <div className={`pa-profile__header${onCreate ? ' pa-profile__header--creating' : ''}`}>
          <div className="pa-profile__back-cell">
            <IconButton actionId="profile.back" iconId="arrow-left" iconSize={16}
              label={t('agent.profile.backToAgent')} emphasis="quiet"
              data-pt-agent-profile-back onActivate={onBack} />
          </div>
          <div className="pa-profile__title-cell">
            <TextField
              frameClassName="pa-profile__title-frame"
              value={title}
              framing="inline-edit"
              characterCount
              maxLength={TITLE_LIMIT}
              autoFocus={!!onCreate}
              aria-label={t(onCreate ? 'agent.roster.create.name' : 'agent.profile.identityTitlePlaceholder')}
              placeholder={t(onCreate ? 'agent.roster.create.namePlaceholder' : 'agent.profile.identityTitlePlaceholder')}
              data-pt-agent-profile-title={agent.id}
              className="pa-profile__title-input"
              onValueChange={changeTitle}
              onCompositionStart={() => { composing.current.title = true; }}
              onCompositionEnd={event => { composing.current.title = false; changeTitle(event.currentTarget.value); }}
              onBlur={commitTitle}
            />
          </div>
          {onCreate && <Button actionId="agent.create.confirm" emphasis="primary" density="compact"
            className="pa-profile__create-action" label={t('agent.roster.create.confirm')}
            availability={title.trim() ? undefined : { kind: 'disabled', reason: t('agent.roster.create.nameRequired') }}
            onActivate={onCreate} />}
          <Button
            actionId="profile.change-avatar"
            emphasis="quiet"
            className="pa-profile__avatar-button"
            aria-label={t('agent.profile.changeAvatar')}
            data-pt-avatar-mode={agent.avatarMode}
            onActivate={() => setAvatarPickerOpen(true)}
          >
            <IdentityAvatar agent={agent} />
          </Button>
          <TextArea
            frameClassName="pa-profile__identity-frame"
            value={description}
            framing="inline-edit"
            characterCount
            maxLength={DESCRIPTION_LIMIT}
            minimumRows={2}
            aria-label={t('agent.profile.identityDescriptionPlaceholder')}
            placeholder={t('agent.profile.identityDescriptionPlaceholder')}
            className="pa-profile__description"
            onValueChange={changeDescription}
            onCompositionStart={() => { composing.current.description = true; }}
            onCompositionEnd={event => { composing.current.description = false; changeDescription(event.currentTarget.value); }}
            onBlur={commitDescription}
          />
        </div>

        <AgentProfileNavigationSurface
          value={section}
          onValueChange={setSection}
          label={t('agent.profile.sections')}
          sections={{
            identity: {
              label: t('agent.profile.section.identity'),
              content: <IdentitySection documents={documents} onSave={onDocumentsChange} />,
            },
            extensions: {
              label: t('agent.profile.tab.extensions'),
              content: <ExtensionsSection extensions={extensions} onChanges={onExtensionsChange} />,
            },
          }}
        />
      </Flex>

      {avatarPickerOpen && (
        <AvatarPickerDialog
          agent={agent}
          onClose={() => setAvatarPickerOpen(false)}
          onChange={changeAvatar}
        />
      )}
    </ScrollArea>
  );
}

function IdentityAvatar({ agent }: { agent: AgentRecord }) {
  const mode: AvatarMode = agent.avatarMode;
  if (mode === 'image') {
    return <AgentAvatar className="pa-profile__avatar" name={agent.name} source={agent.avatarValue} size={64} />;
  }
  if (mode === 'emoji') {
    return (
      <AgentAvatar className="pa-profile__avatar" name={agent.name} size={64}>
        <EmojiArtwork emoji={agent.avatarValue} label={agent.name} />
      </AgentAvatar>
    );
  }
  return <AgentAvatar className="pa-profile__avatar" name={agent.name} size={64} />;
}
