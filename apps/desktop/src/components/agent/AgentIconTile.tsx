import { Bot } from 'lucide-react';
import { Avatar } from '@peers-touch/ui';
import type { Agent } from '../../services/desktop_api';

export type AgentIconSource = Partial<Pick<Agent, 'title' | 'name' | 'description' | 'tags' | 'avatar'>>;

const IMAGE_AVATAR_RE = /^(data:image\/(?:png|jpeg|webp|gif);base64,|https?:\/\/)/i;

/**
 * Production adapter for the shared identity Avatar — the same primitive,
 * geometry and initial rule as the user tile and the prototype AgentMark.
 * Named agents paint their first initial; the canonical avatar may be an
 * image, an emoji, or a short glyph (e.g. 小派's "P"). An identity-less agent
 * keeps the neutral Bot mark instead of guessing a letter. Selection and
 * subtle list density stay caller-owned tone via supported Avatar props.
 */
export function AgentIconTile({
  agent,
  size,
  selected = false,
  subtle = false,
  onClick,
}: {
  agent?: AgentIconSource | null;
  size: number;
  selected?: boolean;
  subtle?: boolean;
  onClick?: () => void;
}) {
  const name = agent?.title?.trim() || agent?.name?.trim() || '';
  const avatarValue = agent?.avatar?.trim() ?? '';
  const isImage = Boolean(avatarValue && IMAGE_AVATAR_RE.test(avatarValue));
  const glyph = avatarValue && !isImage ? avatarValue : undefined;
  const background = subtle ? 'transparent' : selected ? 'var(--pt-primarySubtle)' : undefined;

  return (
    <Avatar
      name={name}
      size={size}
      background={background}
      data-identity="agent"
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      aria-label={name || undefined}
      onClick={onClick}
      style={{ fontSize: Math.max(10, Math.round(size * 0.42)) }}
      fallback={!name && !glyph && !isImage
        ? <Bot size={Math.max(10, Math.round(size * 0.5))} />
        : undefined}
    >
      {glyph}
    </Avatar>
  );
}
