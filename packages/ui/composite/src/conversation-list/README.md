# Conversation List

`ConversationListViewport`, `ConversationList` and `ConversationRow` are exported
from `@peers-touch/ui-composite`. Mobile Chat and Agent compose the same display
contract; they do not inherit or copy each other's domain state.

The viewport owns symmetric native scroll allocation. The row owns compact
Chat-derived spacing, title/preview/time tracks and one hover/menu plane.
Adapters supply identity, unread/phase metadata, availability and commands.
Optional reorder delegates to the public `ReorderableList` content appearance,
with trailing actions excluded from row holds. The adapter validates and saves
the stable-ID permutation in its own region.

Governing contract: `docs/architecture/platform/client/ui-system/specs/domain.md`
(`ConversationItem`, shared Web presentation). This is a Web display boundary;
it does not establish native Messaging or Agent execution evidence.
