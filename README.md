# Moonpool · Sprites 2 for Orca

![Moonpool. Create or fork a Fly Sprite in Orca. A navy orca rises from a blue wave beneath two sprites and a silver-gray moon.](assets/Moonpool-cover.webp)

**0.6.0** · [Quick start](docs/quick-start.md) · [Tour and captions](docs/media/Listing-and-alt-text.md) · [Printable overview](https://github.com/miketaheny/orca-sprites-2/releases/download/v0.6.0/Moonpool-quick-start.pdf)

Open Moonpool in a local Orca workspace. Choose your starting point to reveal the form. Opening the panel makes no Fly requests.

| Starting point | What you supply | What happens |
| --- | --- | --- |
| **Create a Sprite** | Leave **Image (optional)** blank or enter a tagged image or digest. | Fly creates a Sprite from its default image or yours. |
| **Fork an existing Sprite** | Enter **Source Sprite** and choose **Existing checkpoint** or **Current state**. | Fly copies files, services and settings. Current state first adds a source checkpoint that may remain if the fork fails. |

Both actions need a signed-in Fly CLI, a **Fly organization** slug and a unique **New Sprite name**. A fork can copy credentials. Review sensitive source data before forking. **Fly may charge for the new Sprite.** Submit once. Moonpool verifies the new Sprite’s identity, checks auto-idle and enables it on that Sprite if needed. Connections and further setup are yours.

## Requirements

Use local Orca on macOS or Linux with trusted workers and a signed-in Fly CLI supporting Sprites 2 (CLI contract checked against 0.5.35). Fork verification may also use the CLI’s authenticated, read-only metadata endpoint through curl. The worker runs under your local account and invokes `fly` in a separate directory. It searches Homebrew, standard Unix paths and `~/.fly/bin`. It uses the Fly login and honors `FLY_CONFIG_DIR`. It ignores environment tokens and workspace defaults.

## Sleep and connections

Fly decides when to suspend. Auto-idle verification confirms a setting only. An open Moonpool panel adds no session. Moonpool never tests a port, starts a proxy or forces suspension. A listener alone says little about real traffic. A silent agent may still be working or waiting for input.

Run Moonpool in a **local Orca workspace**. No remote target is needed. For an on-demand connection, open a local terminal and run a one-shot command such as `fly sprites exec --no-port-forward --org ORG --sprite NAME -- pwd` only when you want to use the Sprite. This can wake it. Let the command exit and avoid background forwarding or an attached remote workspace. Orca SSH can send keepalives. Disable reconnect on launch for a saved target and explicitly disconnect the active link when safe. Check every agent and client first, including parallel work and pending prompts. If unsure, leave it connected. Closing a tab or changing reconnect settings may leave a connection open. External links, traffic and services can prevent sleep. Moonpool cannot control those links or guarantee that external quiet work keeps running.

## Uncertain outcomes

Check Fly for the exact organization, destination, source checkpoints and child auto-idle before taking further action. A timeout or incomplete response may mean a write succeeded. Never blindly repeat a submission. Moonpool leaves an empty local directory at `~/.moonpool-reservations/<org>.<new-name>` after an uncertain write or interruption. Only after reconciling Fly and confirming no operation is outstanding, remove that exact empty directory with `rmdir` to release the reservation. No automatic rollback runs.

## Compatibility

This redesign keeps the plugin identity. It leaves prior sign-ins, approvals, machines, links, job history and local data untouched. It does not import them, resume jobs or provide the former commands. Keep any needed earlier version and tooling separately. Offline tests cover the redesign. Live fork and suspension behavior remain unverified. See [design decisions](docs/decisions.md).

Run `./test.sh` with Node 22+, TypeScript 5.9.3 available to npx and the Orca CLI. The tests use synthetic Fly responses and local loopback sockets. No cloud account is needed.
