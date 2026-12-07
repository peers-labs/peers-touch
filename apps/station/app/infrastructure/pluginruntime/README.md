# Shared plugin runtime

This is Station's process owner for external Channel and Provider adapters.
Public SDK `pluginrpc.Peer` owns the wire, request correlation, bounded dispatch
and cancellation. This package owns child process groups, startup handshake,
shutdown and crash observation.

Business handlers remain in their domains. Provider launch supplies a private
environment and directory. Channel retains its existing catalog lifecycle.
No caller should implement a second stdio read loop or pending-response map.
