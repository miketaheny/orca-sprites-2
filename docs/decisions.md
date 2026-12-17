# Design decisions

## One explicit operation

The panel starts unselected. A named destination lets the worker check for a collision and reserve it across local panels before a write. No background subscriptions or workspace permissions are needed. The only persistent local record is a reservation if an operation is interrupted or unresolved.

Use Fly's structured CLI responses. Create skips the console. A current-state fork records a checkpoint first, then passes its returned ID through the same explicit fork path as an existing checkpoint. This avoids a second implicit snapshot. Moonpool never selects the result as a directory default, enters the guest or cleans up the source.

## Verification boundaries

Check the organization on prefix listings and require matching returned names and IDs. Check the fork source and checkpoint receipt. Compare the child ID around configuration reads and require a boolean auto-idle value. Only a verified false value permits a child-only update. Read back afterward. An incomplete receipt, including missing nested fork identity, leaves the operation unresolved even if Fly created the Sprite.

Fly CLI operations address names. Identity checks cannot make a subsequent update atomic with a lookup. Avoid simultaneous deletion, replacement or renaming. Reservations coordinate callers on this host only. Moonpool never replays a failed command. Fly manages its own authentication and can renew a rejected credential internally.

## No persistent transport

Host API 1.10 offers no ownership-scoped SSH disconnect or reliable per-Sprite accounting of client traffic and active work. A saved target's reconnect preference governs future connections. The plugin owns no SSH session, tunnel, agent or heartbeat to release. It never disconnects an external session based on silence, stale observations or a workspace change.

Offline tests verify command boundaries and non-interference with open local sockets. They cannot establish live service behavior, real suspension timing or whether a particular external client's traffic counts as activity.
