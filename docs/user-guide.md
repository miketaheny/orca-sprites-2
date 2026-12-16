# Moonpool
## A user guide to Fly Sprites 2 jobs in Orca

**Version 0.5.0.** [Start with one plan](first-plan.md). The older installed plugin does not gain these features automatically. A trusted Mac coordinates work. Each approved task runs through a dedicated Fly exec on a linked private Sprite. No shared SSH tunnel is required.

[First look](#first-look-without-fly-charges) · [Controller](#one-time-controller-activation) · [Paid plan](#apply-a-paid-project-plan) · [Phone jobs](#your-first-task-from-a-phone) · [Private previews](#private-previews-with-tailscale) · [Results](#read-the-result) · [Troubleshooting](#troubleshooting) · [Rollback](#upgrade-disable-or-roll-back)

## First look without Fly charges

1. After [installing the reviewed source](#install-the-reviewed-source) and completing the one-time controller setup below, focus a new **local** Orca workspace. Open Moonpool and click **Start project onboarding**. This saves a private workspace reference only. It does not create a Sprite, connect to Fly or run project code. Confirm you selected the intended workspace. The panel requires one matching workspace with an explicit local host and an absolute directory path. An unclassified folder or truncated inventory blocks setup.
2. In the paired private Orca item, send a short request from your phone. Replace these placeholders with an approved repository and a fresh destination.

   > Moonpool, show me a plan for example/garden in the reserved slot. Name the Sprite garden-dev. Use the default base and this bot. Source only. Do not ask for approval or apply anything.

3. Without independent template proof the controller returns a blocked selection without reading the repository. With proof it reads approved GitHub metadata and local Orca item history. Check the displayed slot against the panel, repository, full commit, base, checkpoint, cost warning, destination and bot. This plan creates a local decision record only. Stop here for a first look. No guest, install or background process starts. The coordinating bot and external API accounts may have their own usage costs.

The panel button starts onboarding. It does not silently authorize any action. Reserve each new workspace once. The controller bot can list unused slots. When several exist, choose the displayed slot explicitly. Never use a different slot as a workaround for an uncertain result.

## One-time controller activation

Use a trusted always-on Mac with the [controller requirements](#set-up-the-controller), a local Orca CLI supporting bot items and tools, and GitHub CLI `gh` signed in with read access to approved repositories. The controller uses the saved GitHub login for API reads and a temporary bare Git fetch. Ensure Git and gh are on the controller's fixed search path below. The wizard quotes absolute paths, including spaces, for the single Orca command argument. Verify how your Orca version parsed the tool before using it. Keep the complete folder in place.

1. Install the reviewed build and independently audit a [clean base](#start-from-a-clean-base). Record its exact Fly organization slug, immutable ID, name, clean marker and checkpoint. A saved template alone cannot establish a Moonpool link or prove marker compatibility. There is no automatic import. For npm or Vite, include compatible Node, npm and Python 3 on the base. Keep it free of repository data, device state and logins.
2. Pick an existing trusted controller bot and create a dedicated **private** Orca item in its chat. Ask the bot to use `orca bot item add --title "Moonpool approvals"` in that chat. Make a harmless owner comment yourself, or answer a harmless pairing question there. Verify the item number and your owner comment event ID, such as `e27`, in the private item activity or with `orca bot item show N` on the Mac. Keep the item open. Do not send the event log to a bot or another person.
3. In a private local terminal in the reviewed source directory run the following command.

```sh
python3 -IB onboarding.py controller
```

4. Verify the executables before approving the read. Enter the item number and your own event ID. Verify the owner account, item UID, bot ID and chat shown on the Mac. Stop if any are unfamiliar. The controller pairs only that identity and item. Choose additional allowed target bot IDs if needed. Type `list` for optional read-only GitHub.com repository and Fly organization suggestions. Choose each explicitly or press Enter for manual entry. For manual setup enter exact trusted GitHub names separated by spaces. Use canonical capitalization.
5. Enter the default clean base first. Add individually approved override bases if needed. Enter the absolute Fly executable path if automatic discovery will miss it. Choose the default loopback port and whether to suggest a private preview. Review the summary before saving. Configuration stays under `~/.config/sprites-two`. This stores no API keys and grants no automatic spending authority.
6. Approve registration of the `moonpool-controller` stdio server on the displayed existing bot. The controller lists tools first and refuses a conflicting name. Verify the tool in Orca. Rerunning controller setup reuses the defaults and offers to add trusted repositories and confirm registration again. Finish pending plans before changing policy. Changes invalidate earlier decisions.
7. Give the bot the workflow in `workflows/moonpool/SKILL.md` through supported owner-managed instructions or paste the following into the private item. Leave Orca-managed files alone.

> Use Moonpool by default for these projects. Use moonpool_slots and moonpool_plan for new projects and the project's moonpool_request_job for individual tasks. For a first look show the plan and stop. For approval post the exact returned context, question and option labels to the returned private item using Orca's one-question item set action. Wait for my answer. Use moonpool_apply with the same decision, including the unchanged task for jobs. Use moonpool_progress and advance only successful steps. Stop on uncertainty. Never switch to SSH, launch locally or change permissions.

The bot posts a native decision from the paired chat. The exact form below uses the returned item number in place of N and the returned context on standard input, with no wrappers, edits or extra options.

```sh
orca bot item set N --status needs-you --comment-file - --ask 'Approve only this Moonpool action and its stated costs?' --option 'Decline' --option 'Approve once'
```

**Trust boundary.** Only pair a bot and private audience you trust with the project and task text. The tools cannot take an approval flag. The controller reads the local Orca item and checks the pinned identity, exact new question, selected label and later owner answer linked by question event ID. A prompt, pasted reply, Slack button or unrelated comment cannot authorize it. A bot with unrestricted shell, local file writes or direct Fly access could bypass this workflow entirely. Restrict those privileges separately. Keep API tokens, credentials, private access links and raw output out of prompts and item history. Treat the host account and everyone who can edit the controller as trusted.

## Apply a paid project plan

> Plan example/garden on the approved base for garden-dev. Use the reserved slot, this bot, npm and Vite on port 5173. Suggest private preview. No lifecycle hooks. Ask me before applying.

A plan pins the default branch commit and reads root manifests and lockfiles without running them. You may select another approved base by exact name or an existing approved bot by ID. Override the port explicitly if ambiguous. Review the exact action list. The available setup choices are below.

| Choice | Guest action after approval |
| --- | --- |
| `source` | Fork and seed only. This is the default and the fallback for unsupported stacks. |
| `install` | Also run npm ci from the root package lock with lifecycle scripts disabled. |
| `vite` | Also run the repository's Vite entry point directly on IPv4 loopback with a strict port. This executes project code. |
| `vite-hooks` | Also allow npm lifecycle scripts. Choose only after reviewing the repository, lockfile, dependencies, registry access and code. |

The automated path supports root npm projects with an unambiguous package lock. A simple Vite dev script can supply the port. If the script is custom, inspect it before explicitly requesting the `direct-vite` override. This bypasses custom script logic. Other lockfiles, unsupported stacks or package authentication need a source-only plan and private guest setup. A project requiring private registry access needs guest credentials supplied separately by an authorized person. No controller login is copied. Never enable hooks merely to get past an error.

**Before paying**, verify the slot, organization, base ID, checkpoint, destination, GitHub revision, installation policy, port and target bot. This approval includes registration of the named project tool. There is no dollar cap. A persistent disk, guest compute, network and later model use can cost money. Tap **Approve once** only for the exact question. Use **Decline** to stop. Only one question should be pending on the paired item. The first apply must verify the answer within 15 minutes of the plan. A verified project can advance for one hour. No automatic fallback to another base or organization occurs.

The controller checks private Fly identity, current checkpoint, list and detail. It then forks, requires matching origin, initializes a fresh guest identity and resolves the workspace to the child. A temporary bare fetch supplies just the pinned commit and its tree as a Git pack to an empty checkout. The guest gets a shallow detached HEAD without a remote or controller credentials. The pack limit is 16 MiB. Submodules and LFS objects need separate handling. Only approve repositories whose tracked files are safe for the guest. Large transfers or failed source reads can leave a billable child.

Each apply advances at most one eligible step. A detached observer records the result. Ask “Continue Moonpool decision … from its last successful step” if the bot's turn ends. Use the same decision ID. Local progress never wakes Fly. A successful fork is already linked even if a later step fails. Interrupted observation can leave an unknown step. Use panel **Recover** for eligible guest markers. Never repeat a fork or overwrite a checkout. An expired partially completed plan with only successful operations can request a new owner decision via `moonpool_renew`. Failed, uncertain or conflicting state needs reconciliation before further work.

Registration happens after the approved guest steps. Check the generated project tool name in the target bot's tool list. The same controller bot uses its paired item. For a different bot, create a dedicated private item on that bot and select **Pair this project's phone approvals** in the Mac wizard. Verify your owner comment and the exact target. For existing linked projects prepare and register the local profile first, then pair and supply the independently verified guest HEAD revision. If Orca omits required identity fields, stop. A local ticket is a separate authorization path with different permissions.

For **private preview**, the plan saves the preference and port. Run the [private network wizard](#private-previews-with-tailscale) on the Mac for browser authentication, device approval, grants, shields and Serve. The private address appears only on the Mac. Vite startup checks loopback briefly. A detached process can exit later or affect idle. To retire it, remove the preview first and inspect the process against `~/.sprites-two/vite.pid` on the guest. A PID alone is insufficient proof of identity. Stop only your own verified process.

## Your first task from a phone

In the paired private item ask the project bot for a single job.

> Use Moonpool for Garden. Ask me to approve one Git integrity check. Give me the job ID and report the result here.

The project tool proposes the exact project, mode, HEAD, task and spending boundary. Verify them and choose **Approve once**. The bot passes the unchanged task back with the decision. No Mac ticket is needed. A check uses an empty task. A review or build accepts up to 1,000 printable characters on one line. The owner item displays the task, so exclude secrets. A build grants workspace writes. Existing working changes are visible even when HEAD matches. A changed HEAD blocks launch on the guest.

> Ask for one read-only review of Garden's empty-cart handling. Leave findings privately on the Sprite.

If the conversation stops, ask for local progress by decision ID or status by job ID. An example reply is “Git integrity check exited successfully. No other open jobs recorded. Fly suspension unconfirmed.” The bot cannot guarantee continuous monitoring or intercept all workers. A missing answer, ambiguous event, stale decision or changed task is a stop condition. Never approve a second launch to resolve an uncertain first one.

## Start here on the Mac

For existing links, private networking or the fallback ticket path, open a private Mac terminal in the reviewed source folder. Run the owner wizard below. Controller registration uses the separate command above.

```sh
python3 -IB onboarding.py
```

Choose a linked workspace. Compare the organization, Sprite name, immutable ID and workspace ID with your records before typing `select`. A completed fork shows its child. An unlinked base is excluded. Selection uses local records. You can leave at any approval prompt by pressing Enter. Previously approved steps remain in place.

| I want to | Choose |
| --- | --- |
| Add or resume a private device or web preview | **Hosted Tailscale only · set up or resume and optional preview**. Follow [Private previews](#private-previews-with-tailscale) for prerequisites and approvals. |
| See the last recorded network step without waking Fly | **View local network progress** |
| Connect a trusted bot | **Prepare or show bot profile**, then [register its server once](#give-one-bot-access) |
| Give the bot one task | **Authorize one bot job**, then tell the bot the printed ticket, mode and task |
| Retire a preview | **Stop this private preview**, then optionally block inbound access and disconnect the dedicated device |

Run the same command again whenever you need another menu action. The wizard saves confirmed choices privately. It never registers tools, changes bot instructions or sends a task. Creating a local profile, viewing local progress and issuing a ticket make no Fly requests. A grant can let a connected bot spend money immediately. Only the owner should operate the wizard.

## Set up the controller

Use one trusted, always-on macOS or Linux machine. Use the same operating system account, home directory, Fly configuration and local journal for the panel and bot. Keep the controller workspace local. An existing SSH workspace may reconnect independently.

You need Orca 1.4.310 or later with bot tools support, Python 3.9 or later, Git 2.31 or later, curl and a trusted Fly CLI 0.5.34 or later with Sprites 2 support. Use a saved Fly login with only the organization and permissions needed for metadata and exec. Usage, forks and checkpoints may need additional rights. Review the billing account and idle policy. Never put a token in a command, chat, repository or configuration example.

The trusted worker runs Node and Python as your account. It can read process arguments for client hints, run Fly, access the selected Git repository and maintain local files. Orca grants `workspace:read` for context and terminals and `agent:read` for activity hints. The optional MCP program runs separately under your account. Orca plugin permissions do not sandbox that program.

### Install the reviewed source

Keep the complete reviewed folder in a stable location outside untrusted projects. Use the exact quoted server command printed by the wizard. Keep the folder protected from edits by projects and bots. These examples use `/opt/moonpool` as a placeholder. Substitute your own location. If you already have Sprites 2, read the upgrade section first.

```sh
orca plugin list --json
orca plugin install "$PWD"
```

Review the source, publisher, capabilities and approval fingerprint Orca presents. Approve only that reviewed build through Settings → Plugins or by repeating the install command with `--approve` and the exact displayed fingerprint. Local folders can have a local publisher. Keep the key shown by Orca for later management. The plugin ID is still `sprites-two`.

### Link an existing project

This section is for an existing Sprite. New controller plans create the link automatically.

1. Focus the intended local workspace. Run **Moonpool · Show workspace ID for linking** in Orca. Keep that exact ID private. A folder name or branch cannot substitute for it.
2. Independently verify the Fly organization slug, Sprite name, immutable ID and Sprites 2 generation. Require private URL authentication and authenticated or internal services. Enable automatic idle and use persistent storage. Prevent renaming, deletion and name reuse during operations.
3. On that guest, using an authorized private administrative session, prepare a trusted Git checkout in the exec user's `~/project`. Create `~/.sprites-two` with mode 700 and `~/.sprites-two/id` with mode 600 containing only the immutable ID on one line. Verify any existing ID before making changes. Close your own setup session when finished.
4. For review and build, install and separately authorize Codex on the guest. Require support for `codex exec`, stdin prompts, output files and the read-only and workspace-write sandboxes. Review guest instructions, extensions, network policy, tools and model account. Restrict access to this project. Keep secrets and unrelated data out of reach. Do not copy controller credentials.
5. On the controller, create the private directory. These shell steps preserve an existing file. Edit the file in a trusted local editor and merge any existing mappings.

```sh
umask 077
mkdir -p ~/.config/sprites-two
chmod 700 ~/.config/sprites-two
touch ~/.config/sprites-two/config.json
chmod 600 ~/.config/sprites-two/config.json
```

Both paths must belong to your account and must not be symlinks. For a first link use this minimal example with your own values. Skip this file edit if your project is already linked.

```json
{
  "projects": [
    {
      "workspace": "workspace-example",
      "org": "example",
      "name": "garden",
      "id": "sprite-example",
      "aliases": ["garden-dev"]
    }
  ]
}
```

Use unique workspaces, organization and ID pairs, and organization and name pairs. Aliases only help identify possible clients. One invalid project can block the configuration. For another project use another workspace and profile. Never change a profile to redirect a pending request.

If needed, add a top-level `fly` field with the absolute path to the executable. Automatic discovery checks `fly` and `flyctl` in `/usr/bin`, `/bin`, `/usr/local/bin` and `/opt/homebrew/bin`. A home-directory install needs an explicit absolute path. Shell shortcuts and a literal tilde will not expand in JSON.

Open **Moonpool** and choose **Local jobs**. Confirm the organization and name. **Refresh Fly** requests control-plane metadata and usage without opening a guest shell. Stop if identity, privacy or access is uncertain. Guest identity is checked again when work starts.

## Give one bot access

Use this manual fallback only for existing projects without a registered project server. New controller plans register the selected bot automatically.

Choose a trusted bot with a private audience. Restrict its other tools, shell access, file writes and inherited servers. A process that can rewrite the policy or invoke Fly directly can bypass this workflow. Do not enable unattended work for a bot that accepts untrusted requests.

Run the [owner wizard](#start-here-on-the-mac), select the project and choose **Prepare or show bot profile**. Confirm the local save for a new profile. It starts with spending and recovery off. Existing profiles retain their permissions. If several bot profiles already point at this project, select the intended one. Write down the exact server command shown. Profile access applies to every client registered with that command. Give it to just the intended bot.

Run these commands on the controller for the intended local bot. Replace `helper` with its Orca name and the text inside the quotes with the server command printed by the wizard. The quoted command is one argument. The server needs the complete source tree including `src/runtime.ts`.

```sh
orca bot list
orca bot tools --bot helper
orca bot tools add "/usr/bin/python3 -IB /opt/moonpool/moonpool.py garden default" --name moonpool --bot helper
orca bot tools --bot helper
```

Check that the intended bot has one Moonpool server. Start a fresh chat if necessary. Review any tool approvals Orca or your agent requires. Allow only what you intend. The registration pins the project by profile regardless of panel focus. The tool accepts no workspace, hostname, executable or shell command. Use a separate bot for each project when possible. There is no global server registration or need for a development plugin.

### Set the default workflow

Use owner-managed persistent instructions if your bot supports them. Otherwise paste this workflow into your private conversation before assigning work. Leave Orca-managed `AGENTS.md` files alone because Orca can replace them. For agents that support project skills, the reviewed folder `workflows/moonpool` contains an optional `SKILL.md` template. A skill may need explicit invocation.

> For approved unattended Garden work, use the Moonpool server first. Verify owner, task, ticket, mode and spending approval. Call moonpool_submit once. Return the job ID immediately and use moonpool_status to collect the result. If the ID was lost, ask for status by ticket. Report the process state, unverified agent claim and client warnings privately. Stop on uncertainty. Only use moonpool_recover on an unknown job after explicit paid recovery approval. Never switch to SSH, local execution or a different worker. Never alter permissions or send raw reports.

### Authorize one task with a fallback ticket

In the wizard choose **Authorize one bot job**. Select check, review or build. Verify the project, bot profile, mode and proposed ticket. Type the displayed grant phrase only when you approve the cost and permissions. Copy the resulting ticket into your private request. The examples in this guide use sample tickets. Substitute your printed value.

Each ticket authorizes **one launch of its mode**. It is a reference, not a password. The wizard shows an unused ticket instead of adding another. If spending is off with exactly one unused ticket, it offers to authorize that ticket explicitly. It refuses to reactivate several grants or dormant recovery authority together. An existing profile with recovery already enabled retains that permission. Revoke unwanted grants using the advanced instructions below.

The owner grants a mode on a project. The bot chooses the task text within that mode. This grants real discretion and carries no dollar ceiling, expiry or time limit. Policy cannot verify who wrote a chat message. Use upstream spending controls and approve only modes and audiences you trust. Each Codex job may consume both Fly and model budget. The coordinating bot may also incur model charges.

A panel confirmation authorizes its own operation independently. Bot tickets do not restrict panel users.

## Routine work

| Request | Tool input | Scope |
| --- | --- | --- |
| Git integrity | `moonpool_submit` with `ticket`, `mode` set to `check` and `task` set to an empty string | Guest Git runs `git fsck --no-progress` |
| Review | Same tool with `review` and a task | Guest Codex uses read-only access |
| Edit | Same tool with `build` and a task | Guest Codex uses workspace-write access |
| Result | `moonpool_status` with either `job` or `ticket` | Local only, including older records |
| Recover | `moonpool_recover` with `job` | Paid guest marker read for an unknown job |

Task text for Codex must be nonblank and at most 4,000 characters. Keep it specific and free of secrets. It goes through stdin to the guest. The model sees the task and may read repository context. A sandbox does not make hostile repositories safe.

> I authorize one paid read-only Garden review with garden-review-2. Look for missing empty-state handling in the cart. Leave findings in the private guest report. No edits or external actions.

> I authorize one paid Garden workspace edit with garden-edit-3. Add an empty-cart message and a focused test. Run only that test. Leave changes uncommitted. No network, deployment or service startup.

The panel offers independent controls. Select the focused project's action, read the consequences and choose **Confirm action**. Panel review uses a fixed review instruction. Panel build reads the guest's `TASK.md` and requests tests. Bot build uses the supplied text directly. Neither path syncs your laptop files automatically.

## Read the result

A full job ID has 32 lowercase hexadecimal characters. **Local jobs** shows open jobs and the latest eight closed operations. Status by ID searches the bot profile's entire journal. Requests using the same ticket and exact text return the recorded job. A new ticket could start another job.

| State | What to do |
| --- | --- |
| `running` | The local supervisor is active. Leave it alone even during silence or an approval wait. |
| `success` | The process reported a successful exit. Check its claim and inspect the work. |
| `failed` | Execution failed or a prerequisite failed. Investigate possible partial changes before authorizing anything else. |
| `unknown` | The observer lost reliable evidence. Assume the job could still be active. Do not launch a replacement. |

Bot Codex results can include `agentClaim`. A `done` claim needs verification, `findings` calls for reading the review, `blocked` needs human attention and `needs_review` means the response lacked a recognized final line. A successful process can report blocked. For example, “Review exited successfully and reported findings. Inspect the private report before deciding on edits.” Never infer a passing test from that message.

Inspect `~/.sprites-two/<job-id>/report.md` on the guest privately if available. Check the actual diff and test evidence there. Raw agent output, report contents, process arguments and access links stay out of tool replies. Guest reports are untrusted and may contain private code. Treat the conversation, provider history, guest logs, backups and local journal as sensitive. The journal stores operational IDs, tickets and a task hash. A hash may reveal predictable text. Do not attach these files to public issues.

### Quiet work and recovery

The foreground command owns a dedicated native Fly exec without a TTY, automatic forwarding or silence timer. The host observer can outlive the panel or MCP session. Keep the host awake. Transport loss, crashes and guest limits can interrupt observation or execution. There is no input relay. If a task needs approval, use the original authorized interface if available. Never approve automatically or stop another client to unblock it.

One check and one review can overlap on a project. Writes and other operations are serialized in this journal. An unknown result blocks new work there. Other controllers and direct users can bypass this coordination. `otherOpen` counts other running or unknown records on the linked Sprite. Client hints are advisory.

For lost contact, first use local status. Only for an unknown job, use **Recover** in the panel after checking the target and cost. Alternatively set both `allowRecovery` and `approveSpend` true and tell the bot “I authorize one paid marker read for this unknown job. Recover by ID and report status.” Turn recovery off afterward. That switch permits repeated authorized probes while enabled. Recovery reads the original marker without running the task again. A missing marker leaves the result unknown. Preserve the journal, inspect Fly sessions and guest evidence privately and reconcile under exclusive access. Never remove a record to retry.

### Sleep, previews and charges

When the foreground process exits, its observer releases that job's lease. The last exit gives Fly a chance to idle. Only a later Fly observation can show suspension. Local reads, panel focus and bot status do not contact the guest. **Refresh Fly** samples metadata and trailing 24-hour CPU usage. The status bar shows a cached reading. A warm or running sample is no promise about the next minute.

Check automatic idle, other jobs, shared Orca SSH workspaces, port forwards, reconnect settings, hot reload, browser tabs, monitoring and incoming traffic. Local process matching can miss clients or include unrelated ones. Repeated running readings 15 minutes apart are a reason to investigate. Leave unrelated clients untouched. Moonpool never forces sleep.

A foreground preview process keeps its job open. A detached service can remain configured after a job ends. Traffic or a daemon may affect idle. Avoid health polling. Close only your own tabs and sessions. Manual interactive SSH is a separate choice for hands-on work and can keep the guest running.

Add a nonnegative numeric `cpuUsdPerSecond` to a project for an estimate at your own rate. Data may be partial or delayed. Name reuse can distort it. Disk, memory, network, checkpoint and model charges are separate. Check provider billing.

## Start from a clean base

Skip this section for an existing linked project. For manual provisioning use the panel. First audit a durable, private, idle-enabled base with Git, Codex and `ssh-keygen`. Keep it unregistered and free of credentials, device state, project data, custom init, services, labels, image authentication and secrets. Check for hidden files and grants. The built-in checks cannot prove cleanliness. Write a chosen nonsecret marker to `~/.clean-base` before creating the approved checkpoint through Fly. Pin the current checkpoint ID without its prefix.

Use this project entry instead of `name` and `id` at project level. Set `approvedClean` true only after that audit.

```json
{
  "workspace": "workspace-example",
  "org": "example",
  "destination": "garden",
  "base": {
    "name": "clean-tools",
    "id": "sprite-base",
    "checkpoint": "v3",
    "marker": "tools-v3",
    "approvedClean": true
  }
}
```

Choose **Fork clean base**, review the destination and confirm charges. Moonpool checks the base, required child origin, marker, tools and common credential locations. A successful child gets its own identity marker, fresh Ed25519 key and initialized project. Keep the base mapping and journal together. Verify the child ID, seed the repository privately and authorize guest Codex separately. Select the linked child in the owner wizard to prepare its bot profile. Never enroll the base or fork an enrolled project.

**Create checkpoint** captures sensitive guest disk state. Coordinate with all users, stop writes safely and review the data first. A checkpoint can include credentials and device identity. Never use a project snapshot as a clean template. Moonpool does not restore, delete or automatically recreate disks.

## Transfer selected Git commits

Seed a common baseline separately. In a trusted local SHA-1 repository review `git log -p BASE..HEAD`, including deleted secrets and binary objects. Add a `bundle` object to the project with `repo` set to its absolute directory, `base` to the full common commit already on the guest and `tip` to the full, distinct local HEAD. Require a linear range without merges, at most 16 MiB bundled.

Choose **Send Git range** and confirm the displayed hashes. Unpushed commits are included. Edits and untracked files stay local. The guest verifies and imports to `refs/sprites/<tip>` without checkout. Inspect that ref before integrating it. An existing ref blocks import. There is no history bootstrap, recursive submodule transfer, LFS download or automatic return of guest edits. Use your separately approved Git workflow to bring changes back.

## Private previews with Tailscale

For custom control servers use [Headscale device enrollment](headscale-device.md). The following wizard requires a matching signed-in hosted Tailscale account on the Mac. It checks the control origin and suffix before paid enrollment.

This optional path is for an owner at the Mac. It works independently of the bot. You can leave it off and still use all job features. It uses native Fly exec for short setup steps and a dedicated guest userspace Tailscale daemon. It never opens a controller SSH tunnel, uses Funnel or publishes a Fly service.

### Before enrollment

- Use a private local Mac terminal and trusted default browser with no recording or shared browser history. Browser enrollment requires macOS and `osascript`. This release targets Mac controllers and Linux guests.
- Use a trusted Linux Sprite with persistent home storage, Python 3.9+, readable `/proc/net/tcp` and `/proc/net/tcp6`, and compatible `tailscale` and `tailscaled` binaries on the guest exec path. The daemon must support userspace networking, private state and socket paths, and disabled log uploads. The CLI must support JSON status, Serve status, prefs and background HTTPS Serve. The guest must permit a detached daemon. No kernel TUN device, route advertisement or shared system daemon is needed.
- For a clean base, install only the binaries. Keep the base signed out with no daemon, sockets, saved state or enrollment data. Leave the older project field `tailscale` absent or false. That older fork option configures the default daemon's hostname and route acceptance and is separate from this workflow. The new helper refuses system Tailscale directories even if empty. Never delete another device's files to make it work.
- Complete the project link or fork first. Use a fresh, unique device name for each Sprite. Never copy `~/.sprites-two/network`, restore an enrolled disk to another Sprite or share its identity. The controller and guest retain a matching binding and pin the device ID after approval. Keep the private controller record with its original project. These checks cannot prevent an administrator from cloning a live machine.
- Review trust carefully. The guest daemon runs as the exec user. Processes with that user's access may read device state or control its socket. Keep untrusted code away from that account. If you cannot isolate sensitive device credentials from guest work, leave networking off. Before enrollment restrict outbound and inbound access for the prospective device through your own tailnet policy.
- Enable MagicDNS and HTTPS certificates through the tailnet administrator only if approved. Certificate names can appear in public transparency logs. Use a neutral device name. Configure narrowly scoped grants for just the intended viewers to this device on TCP 443. Check existing broad grants and default access. A private tailnet may allow more people than expected. Moonpool cannot inspect or change your ACLs.

### Choose the project and approve enrollment

1. Open the [owner wizard](#start-here-on-the-mac) and select the linked project. Choose **Hosted Tailscale only · set up or resume and optional preview**. Wait for open jobs to finish before any active network step. Use a quiet maintenance window without other administrators editing Serve or the configuration.
2. For a new device accept the proposed neutral hostname if unique, or supply your own. Enter the exact MagicDNS suffix from your Tailscale console, for example `example.ts.net`. Moonpool reuses existing values and refuses a conflicting project binding.
3. Choose **Tailscale device only** to skip web access. To add private HTTPS, first run your trusted app separately on the guest. Bind it only to `127.0.0.1`. Choose **Tailscale and private HTTPS preview** and supply the HTTP port from 1024 through 65535 if requested. Check the process owner and keep the port reserved until the preview is removed. Another process taking it over could become visible. Avoid debug consoles and administrative pages.
4. Verify the device, domain and port. Type `save` to persist the profile locally. This is a good place to pause if you only want local setup. Selecting device only leaves existing mappings unchanged.
5. Type `wake` only if you approve Fly charges. The wizard asks for each active action by name and hostname. It verifies the Fly target and guest marker before changing network state. Approve enrollment for a new device or inspection for a saved one. The wizard determines the next action. New devices start with inbound shields enabled, route acceptance off and DNS changes off.
6. Complete sign-in privately in the Mac browser. Check the account, tailnet and device. Never paste the link, key or QR code into chat. Moonpool passes an approved login URL to the browser through AppleScript input. Keep browser and provider history private. After sign-in approve the next progress read. If device approval is pending, have an authorized administrator verify and approve just this device in the Tailscale console. Continue in the same wizard when ready.

A device-only setup ends here. To resume after a pause, reopen the same wizard and choose the same project and option. It uses the saved profile and checks the guest before resuming. There is no automatic polling. **View local network progress** shows the last record without waking the guest. An active inspection may finalize the device ID binding. Reconnecting a stopped device can restore saved inbound access and Serve mappings. If the identity changed, a socket is stale or state is missing, stop and reconcile privately. Never create a second identity to bypass a failed step.

### Approve a private preview

The same wizard continues for a preview request. Verify the MagicDNS name, grants, intended viewers, certificate policy, application and port. Type `reviewed` only after checking these yourself. Moonpool records your policy review and cannot change tailnet grants.

If shields are on, the wizard asks separately to allow inbound connections for the **whole device**. Other services may become reachable. Decline if you cannot accept that exposure. Preview approval never removes shields automatically. If you pause after allowing inbound access, it stays enabled until you block it again.

Approve **preview** separately to configure background Tailscale Serve. It maps private HTTPS port 443 at the root to the chosen local HTTP port. There is no arbitrary URL option. Setup checks for one IPv4 loopback listener and cannot authenticate the application. Existing unrelated mappings block setup. An already owned matching preview is reported without replacement.

Open the printed private address on a phone connected to the approved tailnet. Confirm access is limited to intended viewers before using sensitive data. A sleeping guest may be unreachable until deliberately woken. There is no wake proxy.

### Stop or retire the preview

Close your own clients. In the wizard choose **Stop this private preview** before changing ports or stopping the app. It removes only the matching owned mapping and leaves the application alone. Run the wizard again for **Block device inbound access** or **Disconnect this device** as needed. Each action requires approval. Disconnect preserves the identity and leaves the daemon installed.

Stop your own app separately. For permanent retirement, have an administrator verify and revoke just that node, retire its grants and secure its disk and backups. Disable the network profile afterward. Removing configuration alone cannot undo an active mapping.

Serve settings can survive disconnects and restarts. A detached daemon, app, browser traffic or repeated checks can interfere with idle. Use **local** for passive progress. **inspect** is a paid active read and may finalize the local identity binding. A port change, unknown mapping, extra handler, lost ownership marker, incompatible CLI output or interrupted update requires private reconciliation. Never reset all Serve settings. Keep the original port configured until removal. If exposure is uncertain, have the administrator restrict access to this device while investigating.

## Advanced manual fallback

For private policy maintenance, edit `~/.config/sprites-two/config.json` under exclusive access. Back it up securely. Preserve all other fields and the journal. Merge the following optional top-level fields alongside the existing `projects` array. Use the actual resolved child identity for a fork. Do not duplicate profiles already created by the wizard.

```json
{
  "moonpool": {
    "garden": {
      "workspace": "workspace-example",
      "org": "example",
      "name": "garden",
      "id": "sprite-example",
      "approveSpend": false,
      "allowRecovery": false,
      "tickets": {}
    }
  },
  "networks": {
    "garden": {
      "workspace": "workspace-example",
      "org": "example",
      "name": "garden",
      "id": "sprite-example",
      "hostname": "garden-preview-01",
      "domain": "example.ts.net",
      "port": 3000,
      "approved": false,
      "aclReviewed": false
    }
  }
}
```

Set `approveSpend` false to suspend new launches and paid recovery. Remove unused ticket entries to revoke individual grants. Existing work continues. For manual authorization add a unique ticket such as `"garden-check-1": "check"` inside `tickets`. Review all unused tickets and recovery permission before enabling spending. Names use 1 to 63 lowercase letters, digits or hyphens and start with a letter or digit. Never reuse a ticket.

For individual network actions use `python3 -IB onboarding.py garden local` with your actual profile. The profile must have explicit `approved` permission. Replace `local` with `inspect`, `enroll`, `allow-inbound`, `preview`, `stop`, `shield` or `down` only after reviewing the effects above. All except `local` may wake Fly. Inbound and preview also require a selected port and explicit `aclReviewed` permission. Keep both approvals off unless you have made those decisions. Change a saved port only after stopping its old mapping. Do not edit identity pins or remove binding files.

## Profiles and operation limits

Use the default for one controller. Existing private state remains in `~/.config/sprites-two` with no migration. Keep directories at 700 and files at 600. Old unverified reservations must be recreated with the panel. Finish old decisions before upgrading. Do not reuse old approval cards.

For another owner or organization use a separate Mac account for a security boundary. Within one trusted account, set `export MOONPOOL_PROFILE=garden` for the wizard and launch Orca with the same environment, including its worker. Existing Orca processes may keep their original environment. Confirm the profile and slot before use. Names start with a lowercase letter and contain up to 32 lowercase letters, digits or hyphens. The named root is `~/.config/sprites-two-garden`. Use a different bot, item, workspace and destination per controller. Never copy journals or combine profiles. The adapter pins the selection in its command. GitHub and Fly logins belong to the host account and remain shared within it.

The default is six attempts per rolling 24 hours per controller. To change it under exclusive access, set top-level `dailyOperations` in the private config to an integer from 0 through 1000. Zero blocks launches. Fork, seed, install, start, jobs, transfers, checkpoints, recovery and each paid network wizard step count separately. A source-only plan uses zero and applying it normally uses two. Reservations persist before dispatch even on failure. Protect `operations.json` with the journal. Reads, registration, already running services, disk, other clients and provider billing are outside this counter. It cannot limit elapsed time, real currency or model tokens. Check billing independently.

## Troubleshooting

For support use the repository issue tracker with versions, a redacted error code and synthetic steps only. Never share private item data, journals, login output or access links. For uncertain paid results inspect the original job and provider inventory privately before any retry.


| Symptom | Safe next step |
| --- | --- |
| `operation_limit` | Wait for reservations to age out. Review usage before considering another operation. |
| `checkpoint_origin` or missing history | Verify the provider exposes the pinned checkpoint and immutable sprite_id. Missing or ambiguous evidence blocks provisioning. |
| `workspace_changed` or `foreign_profile` | Check the worker profile and local directory identity. Restore the original trusted context. |
| Missing or ambiguous question, changed item, expired approval | Check the paired item, bot and owner, and ensure only one decision was posted. Use a fresh decision only after checking that the previous one launched nothing. Never treat a plain reply as consent. |
| `choose_source_only` or `confirm_direct_vite_override` | Review the actual manifest. Choose source only or explicitly approve direct Vite if the project supports it. Never forward a custom shell command. |
| `preflight_blocked` | Resolve the identity or checkpoint issue first. A blocked plan cannot advance. Confirm no fork record exists before requesting a fresh plan. |
| `registration_uncertain` or `tool_collision` | Inspect the exact bot and server in Orca. Keep the approved project and registration records. Do not replace a server or repeat a possibly successful registration. Reconcile the original command and tool ownership privately. |
| `missing_operation_record` | Stop. The controller has an intent without its matching journal row. Review private backups, actual child identity, sessions and guest markers before manual reconciliation. |
| Bot cannot find Moonpool | Check the bot name, registered command, trusted Python path, source folder, account and tool permissions. Restart the conversation. Installing the panel alone does not register a bot. |
| `bot_disabled`, `workspace_unlinked` or `target_changed` | Compare the profile against the selected workspace and resolved Fly identity. Check that a fork completed. Do not substitute a similarly named Sprite. |
| `root_permissions`, `config_invalid` or `journal_invalid` | Check ownership, modes, JSON, unique mappings and matching operation filenames. Preserve all records. |
| `not_approved` or `ticket_used` | Check the exact ticket and mode, spending switch and separate recovery switch. Read status for an existing ticket. Do not change the request to force a retry. |
| `invalid_task` or `invalid_request` | Use the documented fields only. Supply one lookup key, an empty check task or nonblank Codex instructions. |
| `action_blocked` or stale confirmation | Refresh local jobs. Resolve open operations and review the current target before confirming again. |
| `fly_unavailable` or identity and privacy warning | Check the pinned executable, version, saved account, permissions, generation, URL authentication and services. Keep privacy checks enabled. |
| `job_missing`, `request_uncertain` or lost reply | Verify account, profile, original ticket and journal. Inspect panel history before deciding what happened. Never launch another job on uncertain evidence. |
| Guest failure | Check the project directory, identity file, Git baseline, Codex login, sandbox support and any required panel task file. Raw errors are deliberately suppressed. |
| Current checkpoint visible but history or detail returns HTTP 500 | Treat history as unavailable. The current ID can still be visible. This does not establish that a checkpoint is missing or that a write failed. Preserve the ID and journal. Pause provisioning, verify inventory independently when service recovers and seek provider support if needed. Never recreate or retry blindly. |
| Fork failed or checkpoint uncertain | Check the destination, child ID, origin, current checkpoint and billing. A child may already exist and cost money. Only a recorded pre-submission fork failure without a child permits a fresh confirmation. Reconcile other outcomes manually. |
| Browser does not open | Use the local Mac desktop, check default browser permissions and approved login domain, then inspect privately. Never extract links from logs. |
| Private preview unavailable | Check device approval, correct DNS suffix, shields, grants, certificate permission, app binding and sleeping state. Verify CLI support. A private address alone does not prove reachability. |
| Helper reports uncertain | A change may have happened. Use local progress, then explicitly approve inspect. Compare device state and Serve configuration privately. Do not replace a mapping, remove state or repeat a mutation without evidence. |

## Upgrade, disable or roll back

Back up private profiles and wait for active work to finish. A GitHub installation uses miketaheny.sprites-two. A folder installation may have a different publisher. Avoid running both against one profile. Compare the approved grant and revision, keep the matching owner tools, and retain all journals when reverting. Replacing a plugin does not migrate bot command paths or authorize a new bot.

1. Stop new assignments. Disable controller and project tools, set `phoneEnabled` and `approveSpend` false on project profiles and secure the private controller policy. Ticket spending and item approvals are separate. Let running operations finish and resolve unknown outcomes. Retire active previews before switching versions. Back up the complete private controller directory securely and keep the reviewed source that produced it.
2. Check `orca plugin list --json` for the actual key and source. For a published update from the same trusted source, use `orca plugin update <plugin-key>` and review changes. That command cannot fetch this unreleased local work. For a source change, disable the old panel first with `orca plugin disable <plugin-key>`. Install the reviewed folder as described above. Avoid running mixed versions against one journal.
3. Remove the bot server before moving or replacing its source. The server reads that folder directly. Use `orca bot tools rm moonpool --bot helper` with each actual registered tool name and bot, including the controller, and check `orca bot tools --bot helper`. Remove only the instructions or skill you added. Disabling the panel has no effect on the separate bot command.
4. To upgrade, register the matching reviewed adapter again. Confirm the target and prior records before restoring grants. To roll back, keep the adapter disabled and restore the previous reviewed panel through Settings → Plugins. Older code may not understand new claim markers. Finish recovery with the matching version first. Never overwrite newer records with a stale backup.
5. To remove the panel, use `orca plugin uninstall <plugin-key>` with the actual listed key. Local files, guest reports, Fly disks, checkpoints, device state and billing remain under your control. No automatic migration, deletion or disconnect occurs.

Keep the private journal intact for as long as a ticket might be retried. A second controller, a copied policy without its journal or lost state defeats duplicate protection. This preview still needs end-to-end acceptance for bot routing, guest execution, browser enrollment, Serve compatibility, recovery, overnight idle and costs.

## Return to a reviewed project

1. Select the existing workspace in Orca. Open Moonpool in the right sidebar.
2. Confirm the repository, Sprite and short commit under **Existing project**.
   Opening the panel is local. Stop if the project is missing or different.
3. Choose **Verify existing project**. This can briefly wake the linked Sprite
   and cost money. **Source ready** means the checkout is clean at the reviewed
   revision and the ten tools matched the signed inventory. Repeating the check
   never forks or uploads. The Sprite can sleep with the panel open.
4. Request app setup or a private preview separately when needed.

For **Needs review**, preserve all changes. Check the active workspace and local
record first, then Fly access and inventory expiry. Have the owner reconcile any
changed mapping before retrying. Never start a new project to recover a link.
