# Sprites 2 for Orca

Control an existing private Fly Sprite or fork a reviewed base from the focused workspace. Source preview for macOS and Linux. A limited live runner pilot passed. UI and overnight acceptance remain open. [Decisions](docs/decisions.md) · [Verification and listing gates](docs/acceptance.md)

## Trust and setup

Orca 1.4.310+, Python 3.9+, Git 2.31+, curl, and a signed-in Fly CLI 0.5.34+ are required on the host. Use a trusted, patched binary. No legacy Sprite client. The **trusted-worker** runs Node and Python with your local account permissions. It reads local process arguments to infer clients, stores private state, runs Fly with your saved login and can read a selected local Git repository. Orca grants **workspace:read** for context, terminal inventory and focus changes and **agent:read** for possible activity. No installation or approval is automatic.

1. Review this repository and run `bash test.sh`. Install from a reviewed local folder or Git repository in Orca's plugin settings (or `orca plugin install <source>`), and inspect permissions before approving. Update with `orca plugin update sprites-two` and uninstall with `orca plugin uninstall sprites-two` (host config and journal under `~/.config/sprites-two` are kept unless you remove them yourself). Use **Sprites 2 · Show workspace ID for linking** in a dedicated controller workspace. Keep this value private.
2. Create `~/.config/sprites-two` (mode 700) and its `config.json` (600). Set `fly` to an absolute executable path to pin a build. Omit it to check `fly` and `flyctl` in `/usr/bin`, `/bin`, `/usr/local/bin` and `/opt/homebrew/bin`. If Fly CLI is installed at `~/.fly/bin/flyctl`, pin its absolute path in `"fly"` (for example `"/Users/<you>/.fly/bin/flyctl"` or `"/home/<you>/.fly/bin/flyctl"`), because user-home bin directories are not scanned automatically. Use your organization slug, workspace ID, name and immutable ID from Fly. Never put credentials here.

```json
{
  "projects": [{
    "workspace": "workspace-example",
    "org": "example",
    "name": "garden",
    "id": "sprite-example",
    "aliases": ["garden-dev"]
  }]
}
```

3. For existing Sprites verify generation, private access and guest identity independently. Prepare a trusted Git checkout at `~/project` and a private `~/.sprites-two/id` file containing the immutable Sprite ID on that guest. For agent jobs install Codex there and authorize it separately with scoped project access. Never clone a credential store. Keep automatic reconnect off in any separate SSH client.
4. Open **Sprites 2**. **Local jobs** rereads the host journal. **Refresh Fly** requests metadata and trailing 24-hour CPU usage without a shell. The status bar follows workspace focus (even when the panel is closed) and shows the last observed state and count of open (`running` or `unknown`) operations; the **Sprites 2** panel displays the relative timestamp of the last Fly read. Optional project number `cpuUsdPerSecond` enables an estimate using your own rate. Memory, disk, network and model charges are excluded. Name reuse can distort usage. Verify with billing.

Choose a job and confirm. Review uses read-only Codex. Build pre-checks `TASK.md` in `~/project` and uses workspace-write Codex. Both send context to the configured model. Review the guest's settings and repository instructions first. Each record card displays the full 32-character job ID so you can inspect `~/.sprites-two/<job-id>/report.md` on the guest. Check files and tests there before relying on success. A checkpoint captures sensitive disk state. Coordinate with all users before creating one.

## New projects

Instead of `name` and `id` on a project entry, set `"destination":"garden"` and add the following `base` object. Use a unique destination name and separate workspace per project; independent workspaces may share the same clean base.

```json
{"base":{"name":"clean-tools","id":"sprite-base","checkpoint":"v3","marker":"tools-v3","approvedClean":true}}
```

First audit a durable, private base with idle enabled, no services, custom init, labels, secret environment, client data, credentials or machine identities. Review policies and grants. Install Git, Codex and `ssh-keygen`. Place the chosen marker in `~/.clean-base` before taking the approved checkpoint. Pin the current checkpoint. Select **Fork clean base** and confirm charges. The plugin checks metadata, then checks tools and clean-base paths on the child before creating a fresh private Ed25519 key and initializing the project: `.ssh`, `.codex`, `.git-credentials`, `.fly`, `.config/gh`, `.sprites-two`, and `/var/lib/tailscale/tailscaled.state` (rejecting both existing paths and dangling symlinks, and failing closed if `/var/lib/tailscale` exists but is unreadable or not traversable). The journal links the workspace to the child ID and keeps the fork record visible in the child's history. Keep the base mapping and journal together. No automatic remote workspace, login, public listener or disk deletion.

Optional `"tailscale":true` requires a clean guest with `tailscale` installed, a running `tailscaled`, and root or configured `tailscale --operator` write access for the guest user. Tailscale readiness and hostname/route setup (`tailscale set --hostname=<name> --accept-routes=false`) are checked before mutating `.sprites-two/id`, `.sprites-two/identity`, or `project/`. Enroll privately and verify ACLs separately. No auth keys, pairing URLs or inherited state. A failed setup needs manual reconciliation.

## Selected Git transfer

Use a trusted local repository with a reviewed linear SHA-1 range (up to 16 MiB bundled). Inspect `git log -p BASE..HEAD`, including deleted secrets and binary objects. Set project field `bundle` to an object with `repo` (absolute directory), `base` (full common commit hash already on guest) and `tip` (full HEAD hash, distinct from `base`). A new empty fork needs an independently seeded baseline. Confirm **Send Git range**. The verified bundle includes committed unpushed changes. Untracked files and edits stay local. Import fails cleanly without wedging if `refs/sprites/<tip>` already exists; otherwise it creates `refs/sprites/<tip>` for inspection without checkout. No remote login is forwarded.

## Recovery and migration

Refreshing or reopening the panel never submits work. A quiet supervisor remains running. If observation is lost, **Recover** explicitly wakes the same target to check its existing result. Missing or uncertain evidence blocks new launches. Inspect Fly sessions, checkpoint inventory, destination identity, guest markers and private `op-*.json` records before intervening. Never replay an ambiguous fork or transfer. After independently establishing final disposition and confirming no supervisor remains, back up the journal and reconcile the affected record offline under exclusive access. Preserve child IDs. Never edit a running record or erase the journal to retry.

Migrate from prototypes by inventorying outstanding jobs and aliases first. Leave existing sessions alone. Use a fresh configuration, verify each identity and wait for outstanding work to finish before switching controllers. There is no automatic import or uninstall.
