# Bot Integration

> **Status**: active
> **Owner**: Peers-Touch Bot Team

Bot management remains JWT owner-scoped:

- `/bot/create`
- `/bot/list`
- `/bot/rotate-secret`
- `/bot/set-state`
- `/bot/set-profile`

Create returns the common `/message-ingress/{publishing_id}` URL and one-time
secret. Rotation changes only credential material; publishing identity,
sender, conversation history, and command receipts remain stable.

The public ingress and grant management endpoints are documented in
[Message Publishing API](../../../api/message-publishing.md).

Desktop maps the embedded publishing grant into Settings. Desktop and Mobile
receive service plaintext through the shared messaging engine. Desktop
persists common protobuf content for rich rendering and semantic activity
aggregation; Mobile persists the same content and renders at least the derived
fallback in the ordinary message timeline.

## Settings presentation

Desktop and both Settings prototype entries consume `BotsSurface` from
`@peers-touch/ui-composite/bots`. The composite owns the list, localized copy,
creation, credentials and Agent-binding dialogs. Hosts supply data, actions
and public avatar/picker slots; they do not recreate its DOM or CSS.
Bot has no separate UI Identity: it inherits the shared Settings grammar.

The list uses the same inset `ListSection`, compact Secondary add button and
flat `ListRow` as Channels. Bot identity, state, publishing ID and rate limit
precede the subordinate Agent binding. Enablement and automatic replies remain
separate controls. Revoked rows preserve the action track but offer no actions.
The Bot avatar uses the public leading icon slot with `iconAlign="start"`,
aligned to the top of the name and description block. Additional description
lines do not move the avatar down; Channels follows the same identity grammar.


Initial loading, failed acquisition, successful empty and loaded rows are
distinct. There is no manual Refresh. Mutations update confirmed data and
reconcile automatically without replacing the list. A failed reconciliation
retains those rows and offers Retry for the read; it never replays a successful
mutation. Session replacement invalidates pending callbacks and clears drafts
and credentials. Overlapping mutations are serialized.

Creation and rotation show the returned secret immediately, even if a later
list read fails. Secrets remain transient and masked until explicitly revealed;
curl examples use `$BOT_SECRET`. Dismissal clears the issued response.
Binding preserves `expected_version`; failures retain the draft and offer an
explicit reread. Agent catalog loading, failure and true empty are shown
independently, using the Settings runtime's existing Agent projection.
