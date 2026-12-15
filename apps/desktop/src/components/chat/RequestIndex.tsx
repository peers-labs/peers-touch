import { ConversationIndex, type ConversationIndexProps } from '@peers-touch/ui';

// Thin desktop adapter: every ConversationIndex prop (including variant and
// the piano-only navigate/turn/wheel hooks) must reach the shared primitive.
// Hand-picking a subset silently dropped `variant="piano"` and left the
// production rail on the default dots rendering.
export function RequestIndex(props: ConversationIndexProps) {
  return <ConversationIndex {...props} />;
}
