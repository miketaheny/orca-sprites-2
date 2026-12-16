# Design record

1. Bind by exact workspace ID in private host configuration. Validate every project entry strictly (rejecting null `base`, `destination == base.name`, invalid `aliases`/`tailscale`/`cpuUsdPerSecond`, and duplicate workspace, `(org, id)`, `(org, name)`, or `(org, destination)` mappings). A workspace can be local and act as a controller. Never infer a target from a directory, branch, focused terminal or friendly name. The host API does not expose SSH reconnect preferences. Leave SSH ownership and workspace deletion to the operator.
2. Use native noninteractive streaming exec per job. Disable automatic forwarding, pipe only explicit transfers and discard raw output. A detached local supervisor can survive panel closure; it double-forks cleanly (reaping the intermediate child and closing extra descriptors), cleans up finished lease/PID files, applies bounded timeouts to `fork` and `checkpoint` (600 s), and traps `SIGTERM` via `Popen` to terminate and reap the direct child, escalating to kill after three seconds. Avoid a shared keep-awake lease because replacing or clearing it could disrupt unrelated clients. Do not suspend, close SSH or interpret silence as completion. A host crash can still lose observation.
3. Use versioned metadata through Fly's saved login, checking that the configured or discovered `fly`/`flyctl` path is an executable regular file at version `>= 0.5.34` (supporting semver prerelease/build tags). Forward only an explicit allowlist of non-secret config/proxy/locale environment variables (`XDG_CONFIG_HOME`, `FLY_CONFIG_DIR`, `HTTPS_PROXY`, `HTTP_PROXY`, `NO_PROXY`, `SSL_CERT_FILE`, `LANG`, `LC_ALL`) and never forward Fly API tokens. Fail closed on missing identity and URL policy. The CLI ultimately addresses names, so an administrator must exclude concurrent rename, deletion or reuse during operations.
4. Use a private directory, atomic UTF-8 journal replacement (unlinking temp files on write failure), host file locks, strict 32-hex filename-matched `op-<key>.json` validation, and a workspace/project-scoped confirmation digest (`[project, fly, relevant_rows]`). Persist intent before forking the observer, after synchronous local precondition checks (`base.approvedClean`, `base.marker`, `bundle` validation). Lock loss makes an unfinished record unknown. Scope unlinked clean-base records by `(org, id, workspace, destination)` so independent workspaces sharing a base do not collide or wedge each other, and include linked fork records (`child == p.id`) in the linked child's history. Serialize `seen-*` cache merges monotonically under `gate` while keeping network `observe()` outside the lock. Allow check and review together; serialize writes, forks and checkpoints. Single-flight applies only to this journal.
5. The foreground guest shell owns a unique job directory and writes a final marker atomically, with all shell interpolations quoted via `shlex.quote()`. Reserved exit code `43` distinguishes unstarted precondition failures (`~/project` or `~/.sprites-two/id` mismatch, missing `TASK.md` on `build`, already-existing `refs/sprites/<tip>` or missing base on `transfer`) as `failed` instead of wedging in `unknown`; recovery probes remain fail-closed (`unknown`) on exit `43`. Do not start background guest agents, a renewal daemon or an idle SSH shell. Native chat, PTY, approval and unknown clients may be unrelated. Inventory is advisory and never authorizes cleanup. Output, PTY presence and hook age cannot establish completion. Guest results are untrusted claims. Neither disconnected execution nor indefinite transport recovery is guaranteed.
6. Observe manually. Usage accepts empty `usage: []` as `0.00 CPU s` and treats omitted `partial` as complete (`false`), reserving `partial` for explicit `true` or non-boolean values. Keep named preview services separate from active jobs. Local client detection uses `ps -axww -o pid=,etime=,ucomm=,args=` on macOS and `comm=` on Linux, defensive `etime` parsing (`dd-hh:mm:ss`), `argv[0]` and Python-hosted `sshuttle` detection, tightened port-forward matching, and live supervisor child-PID exclusion so quiet owned jobs do not trigger false shared-client warnings. On multi-user Linux hosts without `hidepid=2`, `ps` can include other local users' process arguments; raw arguments are never copied into panel hints or logs, and client hints remain advisory. Process age and repeated running samples prompt investigation after 15 minutes. They cannot establish continuous runtime or ownership. No automatic disconnect. No wakeful health probe on panel open or focus change (focus changes perform only a silent local status-bar refresh).
7. Use panel provisioning instead of a VM recipe to retain explicit approval and persistent disk ownership. Require checkpoint detail ownership and child origin, accept only the exact checkpoint or cp prefix and the immutable ID or organization-qualified source, and check base policies, checkpoint and operator attestation before forking (pre-fork failures record `failed`, post-fork failures record `unknown`). Only a recorded pre-submission failure with no child permits a newly confirmed retry. Clean-base verification uses separate shell tests for existing paths and dangling symlinks because a failed nonfinal command in an AND list bypasses shell exit-on-error and fails closed if `/var/lib/tailscale` is unreadable. When `tailscale: true`, verify `tailscale` and operator write access before mutating `.sprites-two/id`, `.sprites-two/identity`, or `project/`. Tool and marker checks happen on the child and cannot prove a disk contains no secrets. A failed initialization can leave a billable child. Never restore or destroy automatically.
8. Transfer only an explicitly reviewed linear range from a trusted repository (`base != tip`, `repo.is_dir()`, `HEAD == tip`, no merges). Pin a scratch HEAD using a local object alternate with `-c core.fsmonitor=false` and leading `#`/`"` alternate-path guards. Bound bundle size to 16 MiB before reading into memory and keep a 15-second limit on local Git commands. Degrade malformed `bundle` config to a panel hint instead of breaking `local`/`observe`. Verify both ends and import to a dedicated ref. No history bootstrap, merges, submodule recursion or LFS downloads.
9. Python is embedded as source in the worker module to avoid installation-path assumptions. Only fixed code enters the interpreter with a bounded `execFile` timeout (`55 s` aligned with the panel's `60 s` request timeout). JSON travels over stdin. Guest stdout and stderr are discarded. Structured privacy-safe error codes are logged via `orca.log()` while process and Fly diagnostics never become panel messages. This trades diagnostic detail for privacy. The journal contains operational identifiers. Protect backups and guest reports like project data.
10. BSD `ps` shortens a path in a nonfinal `comm` column, hiding a Fly executable installed under a long directory. Request `ucomm` on macOS and `comm` on Linux, with wide arguments (`-axww`) and `pid` on both, and exclude live supervisor child PIDs so quiet owned jobs are not misclassified as unknown shared clients while keeping all client warnings advisory and never closing processes.

## Provenance

Original implementation adapting the owner's job supervision and project checks. No third-party extension code or assets are bundled. References include the [Fly overview](https://docs.fly.io/sprites/sprites-2/overview), [transport limits](https://docs.fly.io/sprites/sprites-2/troubleshooting), [versioned schema](https://api.sprites.dev/openapi.json?version=2026-12-01) and [Fly CLI source](https://github.com/superfly/flyctl/tree/v0.5.35/internal/command/sprites). The plugin uses the installed Orca authoring contract.

## Moonpool source preview

- Keep the trusted worker, command IDs, plugin identity and private file layout. The optional Python stdio adapter loads the exact embedded runner beside itself under isolated Python. Pin the same reviewed source for both. No dependency installation, development panel RPC or separate scheduler.
- Orca's manifest reference allows MCP command and arguments, with no documented plugin-root expansion or per-bot binding. A global contribution would offer a spending path to other agents. Use the supported bot tools command with absolute paths and a fixed profile instead. The workflow is an explicit owner choice. No hook redirects arbitrary workers.
- One profile pins the workspace and resolved Fly identity independently of focus. Recheck against the project under the journal gate. No target, executable, environment, sandbox flag or file path comes from tool arguments. Local administrators and tools running with the same account remain trusted. Protect the adapter, policy, saved login and project from untrusted writers.
- A ticket grants one launch of its configured mode. Journal the profile, ticket and hash of mode and exact text before detaching. Resolve duplicates before evaluating current availability. Read the complete history by ID even after panel truncation. Recovery needs separate spending authority and only reads an existing marker. Preserving the journal is essential.
- Bot Codex tasks use stdin and a private report. Exit 42 means failed, 43 means a guest precondition failed at launch, and 51 through 54 carry a successful process with a fixed untrusted claim. Persist that number atomically on the guest. All unexpected exits are uncertain. The existing panel jobs retain their marker format. Never infer success from elapsed time. No automatic remote preview, polling, teardown or sleep.

## Owner-controlled private networking

- Keep enrollment and Serve out of agent tools. An interactive Mac helper selects a private network profile, resolves the same workspace and child link, shows the target and action, then releases the journal lock while awaiting consent. It rechecks the configuration, records and network binding under the gate and refuses open project jobs. Only explicit paid steps use Fly. A guest lock serializes helper changes. The gate can delay other local reads during a paid operation.
- Keep clean templates unregistered. A separate userspace daemon uses a dedicated state path and socket on the linked Linux guest. Pair a random local binding with the guest directory and pin the Tailscale node ID on first observation. No adoption of system state. No support for cloning, restoring enrolled snapshots elsewhere or reassigning devices. This assumes a trusted guest account, exclusive administration and persistent state. Same-account processes can access the daemon and state.
- Keep daemon output discarded. Filter browser sign-in to Tailscale login URLs and pass the URL via stdin to the local Mac browser bridge. No credential enters argv, the journal, bot tools or chat. Browser history remains private owner data. Device approval happens outside the helper. A missing or incompatible status response needs owner review.
- Separate initial shields-up enrollment, explicit device-wide inbound consent and HTTPS Serve setup. Require policy attestation, matching MagicDNS identity and one approved IPv4 loopback listener. No ACL changes, arbitrary URLs, route acceptance, public sharing or blanket Serve reset. Only remove an exact owned single mapping. The guest lock cannot coordinate outside administrators or prevent later port reuse. Unknown or interrupted changes may need manual reconciliation. Background Serve and the daemon can affect idle independently of foreground work.

## Guided owner setup

- Keep the launch instructions visible in the panel even before a workspace is linked. Use one private interactive Mac terminal for decisions and browser handoff. The panel and MCP cannot authorize network changes.
- Resolve projects locally from the existing private configuration and journal. Exclude unlinked bases and require a successful linked fork record for a resolved child. A template cannot establish a workspace link or demonstrate marker compatibility. Show the exact target and require selection before presenting actions.
- Preserve other projects, existing names, pins and unrelated policy. Reject conflicting identities, duplicate JSON keys, insecure file ownership or modes, symlinks and shared file links. Compare the complete configuration and resolve the target again under the journal gate after prompting. Use the runner's private atomic replacement. File formatting can change. Administrators must avoid concurrent out-of-band edits.
- Keep profile save, paid access, device enrollment, policy review, device-wide inbound permission and Serve approval separate. Resume a recorded binding by inspecting first. Missing guest state after recorded intent needs reconciliation. Never poll or automatically replay a mutation. A local progress read requires no guest request.
- Create bot profiles with spending and recovery disabled. The one-job grant flow rechecks the journal before saving a single mode ticket. Do not stack unused grants or revive dormant recovery. A profile is a local policy shared by clients of that command. The owner registers it separately with the intended bot. No changes to Orca-managed instructions.

## Agency defaults and verified item decisions

- A focused workspace reservation is a local reference. Check workspace.list for a unique explicit local host, then pin the directory device and inode. The owner selects a local workspace and compares its slot to the private plan. There is no automatic import of Air templates.
- The Mac stores the trusted owner, item UID, bot ID, chat ID, allowed GitHub repositories, bot IDs and approved bases separately from project data. The controller and project MCP profiles share the journal. A model may propose an allowed plan. It cannot supply an affirmative permission field or a host command. A workspace checkout, local account or bot with unrestricted access to these files can bypass this boundary.
- Read a fresh item history using the local Orca CLI. Bind the full one-question card to a random decision ID and the plan hash. Require an exact question after the saved last event and a unique later owner comment referencing the question event ID through answers. Pin the owner account and require the positive option. Refuse ambiguous, changed or missing evidence. Fifteen minutes limits first verification and single-job use. A project can advance for one hour, with a new explicit decision for an expired partial plan. A prepared job stores a digest of the task. The private owner card contains its text.
- An approved project can advance through a fixed sequence. Each new operation has its own durable intent, lease and observer. Verify checkpoint history and private generation before launch and require matching fork origin. Resolve the child through the existing journal. A guest marker can recover a lost setup result. Uncertain resources remain blocked. Registration records intent before calling bot tools add and refuses name conflicts or ambiguous retries. External administrators must exclude competing changes.
- Use saved local GitHub access and a temporary bare fetch with hooks disabled. Only the pinned commit and tree travel to the fresh guest. No history bootstrap, automatic remote, credential transfer, arbitrary dev command or repository execution on the host. The supported optional guest path runs root npm ci and direct Vite. Install hooks require a visibly different plan. Detached Vite is a service and is independent of job exit. Private access still requires the Mac network wizard.

## Release candidate 0.3.0

Preserve the sprites-two ID, publisher, MIT license and 0.2.0 default state location. Scope named profiles to separate private roots and pin the selection in adapter argv. Use the same version in the manifest and MCP handshake. Validate the cover against format 2 and distribute only reviewed runtime, documentation and PNGs.

Re-read the exact question and answer before each advance. Require the bot ID from the event itself and the paired owner account. Reject changed history, policy, directory identity or step records. Require independent base audit because API metadata cannot prove disk cleanliness. Keep discovery optional and require explicit confirmation. Reserve six operations per rolling day by default under the gate with an atomic private file. Count attempts conservatively. This cannot enforce provider spend.

Orca accepts one stdio command argument. Build structured argv, serialize with shell quoting once and invoke the CLI without a shell. Verify parsing and tool ownership on a supported live build before release.

### Verify volume-qualified checkpoints before a fork

A Sprites 2 current reference binds a short checkpoint to the unpadded
base64url encoding of the UTF-8 root volume ID. Reconstruct it exactly.
The versioned list and detail GETs on that Sprite can omit owner fields.
Require a unique, complete matching row and identical detail between two
identity and current-reference checks. A suspended history error blocks
the operation. Never wake automatically, trust saved readiness, or retry
a write to fill an evidence gap. Legacy short references still require
owner-bearing detail. Fork origin remains a separate mandatory check.

Permit only the default image and admin-only authenticated HTTP endpoint
when both service representations agree and declare no executable. Check
for a listener before child initialization. Require an owned single-link
0600 clean marker containing exactly the configured slug and a newline.
Its presence never supersedes credential-store checks or owner attestation.
These checks live in ordinary checkpoint and provision functions only.
The draft adapter uses neither function and retains its original policy,
registration and single non-executable output.

### Keep image evidence comparison offline

The experimental comparator in `image_evidence.py` has no runtime, bot
or approval integration. Its only caller is the offline test suite.
A reviewer supplies a trusted descriptor for a stable isolated tree and
independent image and layer identifiers. The module compares those identifiers
with recorded public pins. It does not validate an archive, fetch a manifest,
or infer provenance from a guest. Do not filter out unexpected entries to
make a projection match.

The recorded skeleton and initial home layers (9 and 10) explain specific
Codex and Grok entries. Starting at the projection root, require the exact
`home/sprite` hierarchy and child names, check recorded ownership and modes,
hash regular files and compare only the literal package link text. Refuse
extra entries, redirected parents, hard-linked files and unreadable state.
The enclosing directories are synthetic. Use a trusted filesystem without
concurrent writers, mounts within the projection or unexamined ACLs.

A match is partial evidence. The link target, later layers, startup changes,
accounts and the final filesystem remain unverified. The tests use invented
bytes with independent fixture digests and fixture ownership. They do not
establish that vendor bytes or any guest match. Additional tool state or
unclassified configuration still blocks comparison. Keep the existing
credential, clean marker, checkpoint, fork origin and owner checks in force.
Reconsider only with independent evidence for the final tree and package
target and a separate review of all residual state.

## Reopen reviewed source without provisioning (0.4.0)

A workspace can have a private owner-reviewed entry in ~/.config/moonpool-reviewed.json
(mode 0600). Each workspace ID maps to its isolated profile, the local Orca CLI,
the original provider fork response and a digest binding the config, approval policy
and completed journal sorted by operation key. Only the owner provisions this index.
A workspace, draft or guest cannot enroll itself. Protect the local account and index
as part of the trusted controller. A conflicting mapping or changed journal requires
review. Existing approvals remain consumed. No automatic retry of uncertain writes.

The panel reads the link locally. Explicit verification checks the workspace instance,
the volume-qualified checkpoint and its scoped history and detail, the provider ref
and independent child identity, signed build and current tool measurements, and Git.
A populated project is checked separately from the sealed home and exact seed receipt.
The guest can misreport its state. This evidence authorizes no code execution, transfer,
new instance, job, sign-in or network change. New provisioning still needs separate trust.
Codex version detection uses a unique temporary home removed on exit. Existing home
contents are never cleaned or excused by the verifier.

## 0.5.0 · Local setup and device choice

First open shows pairing instructions without creating a workspace or starting a worker job. A private suggestion can prefill the initial template. The saved controller allowlist governs each selection. Missing proof returns a non-executable selection with no approval token.

Hosted device enrollment checks the local control origin. Custom control uses a separate signed, device-only command and a Mac Keychain client. The helper truncates fractional timestamps to microseconds for Python 3.9 and fences issuance before exchange. No credential or private configuration ships with the plugin.
