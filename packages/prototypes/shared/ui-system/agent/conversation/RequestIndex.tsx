
import { ConversationIndex, ConversationIndexProps } from '@peers-touch/ui-composite';

// Thin prototype adapter: forward the full ConversationIndex contract
// explicitly so the surface-authority chain stays auditable (no spread).
// The piano variant and its wheel hook must reach the shared primitive.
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
