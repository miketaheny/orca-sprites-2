# Design decisions

## One explicit operation

The panel starts unselected. A named destination lets the worker check for a collision and reserve it across local panels before a write. No background subscriptions or workspace permissions are needed. The only persistent local record is a reservation if an operation is interrupted or unresolved.

Use Fly's structured CLI responses. Create skips the console. A current-state fork records a checkpoint first, then passes its returned ID through the same explicit fork path as an existing checkpoint. This avoids a second implicit snapshot. Moonpool never selects the result as a directory default, enters the guest or cleans up the source.

## Verification boundaries

Check the organization on prefix listings and require matching returned names and IDs. Check the fork source and checkpoint receipt. Compare the child ID around configuration reads and require a boolean auto-idle value. Only a verified false value permits a child-only update. Read back afterward. Some fork receipts omit the public child ID. Compare the returned reference and volume with raw Fly metadata, verify the source ID and reference and checkpoint lineage, and require agreement on the child ID from metadata, info and list. A name alone never authorizes a settings change. Missing or inconsistent evidence leaves the operation unresolved even if Fly created the Sprite.

Fly CLI operations address names. Identity checks cannot make a subsequent update atomic with a lookup. Avoid simultaneous deletion, replacement or renaming. Reservations coordinate callers on this host only. Moonpool never replays a failed command. Fly manages its own authentication and can renew a rejected credential internally.

## No persistent transport

Host API 1.10 offers no ownership-scoped SSH disconnect or reliable per-Sprite accounting of client traffic and active work. A saved target's reconnect preference governs future connections. The plugin owns no SSH session, tunnel, agent or heartbeat to release. It never disconnects an external session based on silence, stale observations or a workspace change.

Offline tests verify command boundaries and non-interference with open local sockets. They cannot establish live service behavior, real suspension timing or whether a particular external client's traffic counts as activity.


## Cancellation

Each CLI command has its own POSIX process group. A panel abort, worker shutdown or operation deadline cancels only the outstanding local group, including any metadata helper. The worker waits for process closure and removes temporary files. Cancelling a CLI process cannot recall an accepted Fly write. The reservation remains if any write may have started. An abrupt host crash bypasses normal cleanup.

## Two starting points, one result

Create and Fork have equal weight. Neither is preselected. Choosing one reveals its fields and leaves submission to a separate button. Existing checkpoint requires an explicit ID. Current state names both writes in the button label because the source checkpoint can outlive a failed fork. Both paths verify auto-idle only on the child. Silence from an agent cannot establish that its work or traffic has finished.

## High Tide artwork

The manifest uses the transparent WebP icon and 16:10 cover. The panel retains its built-in cloud glyph. Keep the [tour and print materials](media/Listing-and-alt-text.md) together in the separate media archive so the install ZIP needs only the manifest, license, runtime sources and two WebPs. The [quick start](quick-start.md) follows the panel’s exact labels and order.
