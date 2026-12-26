import { useEffect, useRef, useState, type ReactNode } from 'react';
import { IconButton, Tag, Text } from '@peers-touch/ui';
import { EmptyProfileCover } from '../identity/profile-cover';
import './mobile-profile-identity.css';

type ImageField = 'header' | 'avatar';

interface ImageEdit {
  labels: Record<ImageField, string>;
  unavailableReason?: string;
  onPick: (field: ImageField) => void;
}

export interface MobileProfileIdentityProps {
  name: string;
  avatar: ReactNode;
  coverSrc?: string;
  hasCover?: boolean;
  handle?: string;
  tag?: string;
  presence?: { online: boolean; label: string };
  stats?: readonly { id: string; label: string; value: string | number }[];
  joinedLabel?: string;
  variant: 'self-bleed' | 'self-contained' | 'peer';
  imageEdit?: ImageEdit;
}

/** Renders Mobile profile identity from resolved assets and host-owned image actions. */
export function MobileProfileIdentity({
  name, avatar, coverSrc, hasCover = Boolean(coverSrc), handle, tag, presence, stats,
  joinedLabel, variant, imageEdit,
}: MobileProfileIdentityProps) {
  const self = variant !== 'peer';
  const editable = self ? imageEdit : undefined;
  const root = useRef<HTMLElement>(null);
  const [editing, setEditing] = useState(false);
  const [failedCover, setFailedCover] = useState<string>();
  const visibleCover = coverSrc && failedCover !== coverSrc ? coverSrc : undefined;
  const reveal = useEditReveal(editable ? () => setEditing(true) : undefined);

  useEffect(() => {
    if (!editing) return;
    const dismissOutside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setEditing(false);
    };
    document.addEventListener('pointerdown', dismissOutside);
    return () => document.removeEventListener('pointerdown', dismissOutside);
  }, [editing]);

  const imageAction = (field: ImageField) => editable && editing && (
    <span className={`ptc-mobile-profile-action ptc-mobile-profile-action--${field}`}>
      <IconButton
        actionId={`settings.profile.change-${field}`}
        data-acceptance-id={`settings-profile-${field}-edit`}
        label={editable.labels[field]}
        iconId="edit"
        iconSize={16}
        density="comfortable"
        availability={editable.unavailableReason ? { kind: 'disabled', reason: editable.unavailableReason } : undefined}
        onActivate={() => {
          editable.onPick(field);
          setEditing(false);
        }}
      />
    </span>
  );

  return (
    <header ref={root} className="ptc-mobile-profile" data-me-profile data-variant={variant}
      data-profile-self={self || undefined}>
      <div className="ptc-mobile-profile-cover" data-hero-cover data-cover-image={visibleCover ? '' : undefined}
        aria-label={editable?.labels.header} {...reveal}>
        {visibleCover ? <img src={visibleCover} alt="" onError={() => setFailedCover(visibleCover)} />
          : !hasCover ? <EmptyProfileCover /> : null}
        {imageAction('header')}
      </div>
      <div className="ptc-mobile-profile-identity">
        <div className="ptc-mobile-profile-avatar" data-hero-avatar aria-label={editable?.labels.avatar} {...reveal}>
          <div className="ptc-mobile-profile-avatar-ring">{avatar}</div>
          {imageAction('avatar')}
        </div>
        <div className="ptc-mobile-profile-name-row">
          <Text strong className="ptc-mobile-profile-name" data-hero-name>{name}</Text>
          {!self && tag && <Tag data-hero-tag>{tag}</Tag>}
          {!self && presence && <Tag tone={presence.online ? 'success' : 'neutral'}>{presence.label}</Tag>}
        </div>
      </div>
      <div className="ptc-mobile-profile-body">
        {(handle || (self && tag)) && (
          <div className="ptc-mobile-profile-meta">
            {self && tag && <Tag data-hero-tag>{tag}</Tag>}
            {handle && <Text tone="secondary" data-hero-handle>{handle}</Text>}
          </div>
        )}
        {stats && (
          <div className="ptc-mobile-profile-stats" data-hero-stats>
            {stats.map(({ id, label, value }) => (
              <span key={id}><Text strong>{value}</Text><Text tone="secondary">{label}</Text></span>
            ))}
            {self && joinedLabel && <Text tone="secondary">{joinedLabel}</Text>}
          </div>
        )}
      </div>
    </header>
  );
}

const HOLD_MS = 500;
const HOLD_CANCEL_PX = 12;

function useEditReveal(onReveal?: () => void) {
  const timer = useRef<number | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const cancel = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    start.current = null;
  };
  useEffect(() => cancel, []);
  if (!onReveal) return undefined;
  return {
    role: 'group',
    tabIndex: 0,
    onPointerDown: (event: React.PointerEvent) => {
      if (!event.isPrimary || event.button !== 0 || (event.target as HTMLElement).closest('button')) return;
      cancel();
      start.current = { x: event.clientX, y: event.clientY };
      timer.current = window.setTimeout(onReveal, HOLD_MS);
    },
    onPointerMove: (event: React.PointerEvent) => {
      if (start.current && Math.hypot(event.clientX - start.current.x, event.clientY - start.current.y) > HOLD_CANCEL_PX) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onPointerLeave: cancel,
    onKeyDown: (event: React.KeyboardEvent) => {
      if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return;
      event.preventDefault();
      onReveal();
    },
  };
}
