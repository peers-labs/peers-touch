
import { ConversationIndex, ConversationIndexProps } from '@peers-touch/ui-composite';

// Thin desktop adapter: forward the full ConversationIndex contract
// explicitly so the surface-authority chain stays auditable (no spread).
// Every ConversationIndex prop (including variant and the piano-only
// navigate/turn/wheel hooks) must reach the shared primitive; hand-picking a
// subset silently dropped variant="piano" and left the production rail on
// the default dots rendering.
export function RequestIndex({
  items,
  activeId,
  onNavigate,
  label,
  listLabel,
  disabled,
  placement,
  appearance,
  variant,
  navigateLabel,
  turnLabel,
  onWheelScroll,
}: ConversationIndexProps) {
  return (
    <ConversationIndex
      items={items}
      activeId={activeId}
      onNavigate={onNavigate}
      label={label}
      listLabel={listLabel}
      disabled={disabled}
      placement={placement}
      appearance={appearance}
      variant={variant}
      navigateLabel={navigateLabel}
      turnLabel={turnLabel}
      onWheelScroll={onWheelScroll}
    />
  );
}
