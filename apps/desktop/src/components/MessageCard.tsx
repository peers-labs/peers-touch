import type { ReactNode } from 'react';
import { Flex, Tag } from '@peers-touch/ui';
import {
  Clock,
  CheckCircle2,
  XCircle,
  Info,
  AlertTriangle,
  ExternalLink,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

export interface CardData {
  type: string;
  title?: string;
  body?: string;
  status?: 'ok' | 'error' | 'info' | 'warning';
  link?: string;
  linkText?: string;
  meta?: Record<string, unknown>;
}

interface Props {
  card: CardData;
  onNavigate?: (uri: string) => void;
}

const statusConfig: Record<string, { tone: 'success' | 'danger' | 'info' | 'warning'; icon: ReactNode; labelKey: string }> = {
  ok: { tone: 'success', icon: <CheckCircle2 size={14} />, labelKey: 'chat.card.status.ok' },
  error: { tone: 'danger', icon: <XCircle size={14} />, labelKey: 'chat.card.status.error' },
  info: { tone: 'info', icon: <Info size={14} />, labelKey: 'chat.card.status.info' },
  warning: { tone: 'warning', icon: <AlertTriangle size={14} />, labelKey: 'chat.card.status.warning' },
};

const typeLabels: Record<string, { icon: ReactNode; labelKey: string }> = {
  'cron-run': { icon: <Clock size={14} />, labelKey: 'chat.card.type.cronRun' },
  'channel-sent': { icon: <CheckCircle2 size={14} />, labelKey: 'chat.card.type.channelSent' },
  system: { icon: <Info size={14} />, labelKey: 'chat.card.type.system' },
};

export default function MessageCard({ card, onNavigate }: Props) {
  const { t } = useTranslation('chat');
  const sc = card.status ? statusConfig[card.status] : undefined;
  const tl = typeLabels[card.type] || { icon: <Info size={14} />, labelKey: card.type };

  const borderColor =
    card.status === 'error'
      ? 'var(--pt-danger)'
      : card.status === 'warning'
        ? 'var(--pt-warning)'
        : 'var(--pt-border)';

  return (
    <Flex
      style={{
        border: `1px solid ${borderColor}`,
        borderRadius: 'var(--pt-radius-lg)',
        padding: '12px 16px',
        background: 'var(--pt-surface)',
        maxWidth: 480,
        gap: 8,
      }}
    >
      {/* Header: type badge + status */}
      <Flex direction="row" align="center" gap={8}>
        <Tag leading={tl.icon} style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          {t(tl.labelKey)}
        </Tag>
        {sc && (
          <Tag tone={sc.tone} leading={sc.icon} style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            {t(sc.labelKey)}
          </Tag>
        )}
        {card.meta?.duration != null && (
          <span style={{ fontSize: 12, color: 'var(--pt-muted)' }}>
            {Number(card.meta.duration)}ms
          </span>
        )}
      </Flex>

      {/* Title */}
      {card.title && (
        <div style={{ fontWeight: 500, fontSize: 14, color: 'var(--pt-text)' }}>
          {card.title}
        </div>
      )}

      {/* Body */}
      {card.body && (
        <div
          className="selectable"
          style={{
            fontSize: 13,
            color: card.status === 'error' ? 'var(--pt-danger)' : 'var(--pt-secondary)',
            lineHeight: 1.5,
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
          }}
        >
          {card.body}
        </div>
      )}

      {/* Deep link */}
      {card.link && (
        <div
          role="link"
          tabIndex={0}
          style={{
            fontSize: 13,
            color: 'var(--pt-primary)',
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
          }}
          onClick={() => onNavigate?.(card.link!)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              onNavigate?.(card.link!);
            }
          }}
        >
          <ExternalLink size={12} />
          {card.linkText || t('chat.card.viewDetails')}
        </div>
      )}
    </Flex>
  );
}
