import { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';

import { Icon } from '@peers-touch/ui';
import {
  AgentAttributionSurface,
  AgentAttributionUnavailable,
  type AgentAttributionChip,
  type AgentAttributionDetail,
} from '@peers-touch/ui-composite/agent-attribution';
import {
  TurnAttributionKind,
  TurnAttributionOutcome,
  TurnAttributionState,
  type TurnAttributionEntry,
  type TurnAttributionProjection,
} from '../../gen/proto/domain/agent/agent_pb';

// Derive the icon id union from peers-ui itself so this package needs no
// direct dependency on @peers-touch/ui-assets.
type IconIdValue = ComponentProps<typeof Icon>['iconId'];

// View-layer migration: lucide components are replaced by peers-ui icon ids
// that resolve to the same lucide glyph set through @peers-touch/ui-assets.
// IdCard / BookOpenText have no direct peers-ui id, so they map to the closest
// semantic equivalents (user / book-open).
const KIND_META = new Map<
  TurnAttributionKind,
  { iconId: IconIdValue; localeKey: string }
>([
  [TurnAttributionKind.SKILL, { iconId: 'sparkles', localeKey: 'skill' }],
  [TurnAttributionKind.PROFILE, { iconId: 'user', localeKey: 'profile' }],
  [TurnAttributionKind.MEMORY, { iconId: 'brain', localeKey: 'memory' }],
  [TurnAttributionKind.KNOWLEDGE, {
    iconId: 'book-open',
    localeKey: 'knowledge',
  }],
  [TurnAttributionKind.ATTACHMENT, {
    iconId: 'paperclip',
    localeKey: 'attachment',
  }],
  [TurnAttributionKind.TOOL, { iconId: 'wrench', localeKey: 'tool' }],
]);

const REASON_KEYS: Record<string, string> = {
  context_included: 'included',
  context_truncated: 'truncated',
  context_omitted: 'omitted',
  memory_disabled: 'memoryDisabled',
  no_skills_available: 'noSkills',
  skill_body_unavailable: 'skillUnavailable',
  skill_body_empty: 'skillEmpty',
  tool_succeeded: 'toolSucceeded',
  tool_partial: 'toolPartial',
  tool_denied: 'toolDenied',
  tool_cancelled: 'toolCancelled',
  tool_expired: 'toolExpired',
  tool_incomplete: 'toolIncomplete',
};

export function visibleAttributionEntries(
  projection: TurnAttributionProjection,
): TurnAttributionEntry[] {
  return projection.entries.filter(
    (entry) => entry.outcome !== TurnAttributionOutcome.OMITTED,
  );
}

export interface AttributionKindGroup {
  kind: TurnAttributionKind;
  entries: TurnAttributionEntry[];
  truncated: boolean;
}

// Groups visible attribution entries by kind, preserving first-occurrence
// order. Two different tools must collapse into one counted chip rather than
// render as two identical "Tool" labels; truncated membership flags the group.
export function groupAttributionEntriesByKind(
  entries: readonly TurnAttributionEntry[],
): AttributionKindGroup[] {
  const order: TurnAttributionKind[] = [];
  const buckets = new Map<TurnAttributionKind, TurnAttributionEntry[]>();
  for (const entry of entries) {
    const bucket = buckets.get(entry.kind);
    if (bucket) {
      bucket.push(entry);
    } else {
      buckets.set(entry.kind, [entry]);
      order.push(entry.kind);
    }
  }
  return order.map((kind) => {
    const groupEntries = buckets.get(kind) ?? [];
    return {
      kind,
      entries: groupEntries,
      truncated: groupEntries.some(
        (entry) => entry.outcome === TurnAttributionOutcome.TRUNCATED,
      ),
    };
  });
}

function attributionOutcomeKey(outcome: TurnAttributionOutcome): 'included' | 'truncated' | 'omitted' {
  switch (outcome) {
    case TurnAttributionOutcome.INCLUDED:
      return 'included';
    case TurnAttributionOutcome.TRUNCATED:
      return 'truncated';
    default:
      return 'omitted';
  }
}

function detailTone(outcome: TurnAttributionOutcome): 'success' | 'warning' | 'neutral' {
  if (outcome === TurnAttributionOutcome.TRUNCATED) return 'warning';
  if (outcome === TurnAttributionOutcome.OMITTED) return 'neutral';
  return 'success';
}

export function TurnAttribution({
  projection,
}: {
  projection?: TurnAttributionProjection;
}) {
  const { t } = useTranslation('chat');

  if (!projection) return null;
  if (projection.state === TurnAttributionState.UNAVAILABLE) {
    return <AgentAttributionUnavailable label={t('chat.message.attribution.unavailable')} />;
  }
  if (projection.state !== TurnAttributionState.AVAILABLE) return null;

  const visible = visibleAttributionEntries(projection);
  if (visible.length === 0) return null;

  const groups = groupAttributionEntriesByKind(visible);

  // Collapsed chips stay kind-level; memory is intentionally not surfaced as a
  // source chip (its use is reflected elsewhere). The shared surface owns the
  // expand/collapse and stable data-attribution-* hooks.
  const chips: AgentAttributionChip[] = groups.flatMap((group) => {
    if (group.kind === TurnAttributionKind.MEMORY) return [];
    const meta = KIND_META.get(group.kind);
    if (!meta) return [];
    const kindLabel = t(`chat.message.attribution.kind.${meta.localeKey}`);
    const label = group.entries.length > 1
      ? t('chat.message.attribution.groupLabel', {
          kind: kindLabel,
          count: group.entries.length,
        })
      : kindLabel;
    const representativeOutcome = group.truncated ? 'truncated' as const : 'included' as const;
    const outcomeLabel = t(
      `chat.message.attribution.outcome.${representativeOutcome}`,
    );
    const ariaLabel = group.entries.length > 1
      ? t('chat.message.attribution.groupBadgeLabel', {
          kind: kindLabel,
          count: group.entries.length,
          outcome: outcomeLabel,
        })
      : t('chat.message.attribution.badgeLabel', {
          kind: kindLabel,
          name: group.entries[0]?.name || kindLabel,
          outcome: outcomeLabel,
        });
    return [{
      key: `attribution-kind-${meta.localeKey}`,
      kindKey: meta.localeKey,
      iconId: meta.iconId,
      label,
      ariaLabel,
      actionId: `attribution-kind.${meta.localeKey}`,
      count: group.entries.length,
      outcome: representativeOutcome,
      warning: group.truncated,
    }];
  });

  const details: AgentAttributionDetail[] = projection.entries.flatMap((entry) => {
    const meta = KIND_META.get(entry.kind);
    if (!meta) return [];
    const outcomeKey = attributionOutcomeKey(entry.outcome);
    const reasonKey = REASON_KEYS[entry.reasonCode] ?? 'unknown';
    return [{
      key: entry.attributionId,
      kindKey: meta.localeKey,
      iconId: meta.iconId,
      name: entry.name || t(`chat.message.attribution.kind.${meta.localeKey}`),
      version: entry.version || undefined,
      reasonLabel: t(`chat.message.attribution.reason.${reasonKey}`),
      outcomeKey,
      outcomeLabel: t(`chat.message.attribution.outcome.${outcomeKey}`),
      tone: detailTone(entry.outcome),
    }];
  });

  return (
    <AgentAttributionSurface
      turnId={projection.turnId}
      attemptId={projection.attemptId}
      chips={chips}
      details={details}
      labels={{
        sources: t('chat.message.attribution.sources'),
        details: t('chat.message.attribution.details'),
        pinned: t('chat.message.attribution.pinned'),
      }}
    />
  );
}
