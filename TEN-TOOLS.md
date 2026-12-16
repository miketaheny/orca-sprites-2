# Moonpool ten-tool verifier

New provisioning and transfer require separate proof. Reviewed existing projects can verify the recorded child through the panel. See docs/user-guide.md.

## Optional fresh-fork mode

Independent verification remains the default. Both trust sets ship empty. This review copy has no active approval. Only a separate owner-controlled base may use fresh-fork mode. **A compromised Sprite can lie about files, processes, mounts or command selection.** The checks can catch accidental drift. They cannot establish guest integrity, prevent a race after observation or make unattended execution safe.

### Owner choice

In a future reviewed controller configuration the owner selects the separate base by adding its exact name and signed envelope digest to the private controller policy map named freshBuilds. Absence selects independent verification. An invalid value fails. No request option, environment variable or guest response enables this mode. The approval prompt identifies the risk and inventory, base and checkpoint, destination, revision, steps and spending. The owner must answer the exact protected question for each project. Renewal repeats the disclosure. A policy change invalidates the plan. The earlier offline choice authorizes no live use.

### Reusable Mac inventory

The protected controller release must separately pin the reviewed build policy digest in FRESH_POLICIES. Neither the independent policy set nor guest statements can supply this authority. Use the signature format below with an independently controlled local Air build signer. Keep the private key outside the guest and controller mailbox. The private build-<digest>.json file under the controller root is identified by the canonical digest of the whole signed envelope. Require a single regular owner-only file. The signed request contains stage fresh-build-v1, profile, image, manifest, org, base, parent target ID and integer validUntil in Unix seconds. The builder sets validity and records issued time. The signed report describes the controlled build with owner-build-only boundary and tool privilege. It includes the sealed volume and checkpoint, all ten actual non-login probes, complete dependency layout, hashes, instructions and link evidence. See fresh_build, ten_validate_build and ten_check in src/runtime.ts. No independent child attestation provider is required in this mode.

The Mac checks this evidence during planning and again before submission with actual provider identity, volume-qualified current reference and history. A newly generated fork result must lead to a distinct ID and volume with the exact immutable parent and qualified origin. The fork and child claims bind decision, workspace, revision and destination. No adoption of an existing guest. The independent live challenge protocol described later remains unchanged for default use.

### First checkout

The child receives a nonce-bound path query through isolated non-login Python. The Mac compares the returned hashes, types, owners, modes, exact links, recorded hard-link groups, complete vendor directories, home and marker, startup files, tools and command resolution. Only declared signed hard-link groups can match. Unexpected aliases, mounts or generated state can therefore block a real image. The existing shell checks also run before initialization. The fresh child gets its own key and ID and an empty project directory. The second check allows only the expected initialization changes, validating key metadata without reading key contents. Git initialization waits for the last empty-directory check. Source is the approved detached revision. The exemption ends at first checkout. Bundle transfer cannot use it. Later jobs retain separate permissions.

The host reserves each fork decision, child ID, volume and checkout with exclusive local records in addition to the existing journal and lock. Never clear claims to retry. Reconcile missing or uncertain results against provider and local records before any new decision. No automatic duplicate submission. To repeat for another project reuse the unexpired unchanged signed inventory, then obtain a distinct approval, fork, checks and checkout.

### Remaining inputs and test limits

A future build needs actual payload and dependency closure, six image-pinned system measurements, verified runtime probes and command paths, clean marker and exact sealed checkpoint, a protected host policy and signer, and the owner's separate spending decision. The fixture signer and constructed observations are test data. Only the read-only scanner primitive ran on inert local files. The provider, platform layout, generated key metadata, origin format, mount topology, installed commands and checkout effects have not been tested live. No issuer, private policy, build or guest is supplied. No prior guest findings have changed.

## First and subsequent projects

1. Once per reviewed template, resolve the open dependencies below. Use only the exact inputs in ten-lock.json. In a separately approved build, assemble a fresh Linux amd64 template with normal /home/sprite on the pinned image. Keep project data, accounts, service setup and login state out. Test each route on isolated disposable copies with credentials absent and networking denied. Require no fallback downloads. Record the actual inputs, dependencies, files and probes. No such build has been made.
2. A separate authorized builder would create the unique nonsecret .clean-base marker with exclusive, no-follow creation in the checked home, exact marker plus newline, owner matching the guest, single regular link and mode 0600. Independently check it before sealing and again on the child. The controller never writes one. The marker and approvedClean flag cannot establish trust. Keep the parent unmodified. Do not migrate earlier guest data or treat any prior inconclusive observation as a match.
3. Each project needs a distinct destination and workspace, exact source revision, reviewed plan and fresh approval. Verify the sealed parent and actual history before fork. Confirm the child ID, separate volume, exact origin and proof before initialization. Generate the child key there only. Repeat the child check before a detached first checkout. A fork with an uncertain result or failed child check needs reconciliation, never a second automatic fork. Do not enable accounts, previews, builds or model work as part of this review.
4. Reuse the same pinned package set and verified template across projects. Recheck trust and identity every time. Changes to the image, instructions, routes, inputs, permissions, sealing, checkpoint or proof invalidate reuse. A new proof needs a new challenge. A stale plan requires review. Reconnect uses the same non-login tool selection for the bound child. This does not prove future jobs safe or authorize them. No live timing estimate follows from fixture tests.

## Static selection

The canonical JSON SHA-256 uses Python json.dumps with sorted keys and default separators. TEN_LOCK binds the entire lock. TEN_TREE covers 194 reference records, both Codex routes, the managed package, paths and link traces. TEN_SYSTEM covers further shell, startup, instruction and system fingerprints. The public image index, amd64 manifest and individual URLs, archive and member hashes are in the lock. Target Ubuntu 26.04.1 Resolute, glibc 2.43. Use the recorded ABI and Python inventories. No Noble fallback.

| Tool | Selected route | Required verification before use |
|---|---|---|
| GitHub CLI 2.102.0 | Stock /usr/local/bin/gh | Preserve exact release bytes, no auth helpers |
| Codex 0.159.2 | Stock /usr/local/bin/codex | Verify both link chains, entire package, instructions and runtime additions |
| Antigravity CLI 1.2.14 | Stock /usr/local/bin/agy | Preserve Google binary, no updater |
| Supabase 3.6.0 | Standalone glibc supabase | No npm downloader or local stack |
| Vercel 69.2.0 | vercel launcher, exact matching Linux glibc native module | Pin Node 24.24.0 as node beside the launcher, preserve adjacent module layout. Resolve and seal the remaining npm closure. npmPartial is evidence only |
| Railway 5.89.2 | Standalone static railway | No postinstall |
| Azure CLI 2.94.1 | Resolute /usr/bin/az | Preserve /opt/az Python 3.14 layout, verify shared libraries and disable dynamic installation |
| Tailscale 1.106.6 | tailscale plus matching tailscaled | Keep both inert, no unit, enrollment or state |
| Superlogical Rex 1.0.1 | rex payload from vendor deb | Verify standalone suitability and PAM requirements. No account, service or PAM setup |
| Grok Build 2.0.21 | Unified agent-host as grok | Verify direct operation, exclude image 1.0.44 launcher from selection |

Unqualified names above belong in /opt/moonpool/bin. Resolve all ten in non-login /usr/bin/sh with that directory first, then /usr/local/bin, /usr/bin and /bin. Protect the entire search path, interpreters and helpers. Do not use user shims, source profiles or run install hooks. Keep probes, writable profiles, auth, logs, caches, keys and services out of the seal. Block any unclassified addition. Runtime guidance absent from static evidence, vendor service and checkpoint recommendations, hook behavior, elevated privileges and startup effects require independent review. Never execute instructions as part of verification.

## Trust boundary and gaps

agency.py plan_project returns ten blockers before repository inspection. advance binds the profile to the decision and repeats checks before setup. src/runtime.ts embeds the same gate in launch, provision, setup_job and transfer. The special Codex allowance follows exact measured child verification only. Companion credential, marker, listener and source checks still apply. This candidate requires the full qualified parent reference and immutable source ID even in child origin. A provider returning only a short origin cannot pass. Actual control-plane support is unconfirmed.

### Default independent evidence protocol

The shared controller now verifies signed observations. TEN_APPROVALS ships empty. A future protected controller release could anchor the canonical SHA-256 of a separately reviewed build policy. Its contents include the RSA-3072 public key, exact organization and base record, parent volume, profile and instruction digests, dependency inventory, layout, supplemental hashes and identity of the reviewed protection mechanism. Pin the policy independently of anyone supplying a receipt. A local writable policy, copied private key, project setting, environment variable or guest report cannot enroll an issuer. The controller code and stock verifier must themselves be protected. No production key, issuer or enrollment is included.

1. ten_collect places one private challenge in the controller directory only when an approval pin exists. An independent local process may read the newline-terminated JSON challenge and atomically supply a private, single-link receipt named receipt- followed by the challenge nonce within five seconds. The sender owns receipt removal. The controller removes its challenge. All mailbox input is untrusted. No remote service or guest agent is assumed.
2. The envelope has exactly policy, report and signature. Use unique keys and UTF-8. Canonical digest means SHA-256 of Python json.dumps with sort_keys=True, encoded as UTF-8. Sign the ASCII string Moonpool/v2/ followed by the policy digest, a slash and the report digest with RSA PKCS#1 v1.5 and SHA-256. Encode the signature in standard base64. The stock absolute OpenSSL verifier receives anonymous file descriptors. No receipt supplies a command to run.
3. ten_authority matches the independent policy pin, verifies the signature, checks the original request digest and calls ten_validate_build. ten_check checks the exact reference, stability, service configuration, report schema and age under 30 seconds. Every stage uses a fresh 256-bit challenge. A previous receipt cannot satisfy a new one. Stage, workspace, destination, immutable target and source revision where applicable are bound. Fork and child phases also bind actual control evidence and full parent checkpoint. Proof does not replace owner authorization, live history checks or the existing pending-operation journal.
4. The verifier compares a signed observed inventory with separately derived requirements, including exact hashes for package members, 16 library providers, 65 Azure importers, six image-pinned system measurements required from the builder and the approved dependency set for each tool. It checks installed regular-file layout, virtual link resolution, both Codex routes, startup instructions, marker fingerprint, searched paths and resolved command hashes. Empty or changed dependency evidence fails. The approved inventory must be complete before pinning. The controller cannot discover an omitted transitive dependency from a signature alone.
5. measure.py is a local builder primitive. Given a trusted directory descriptor in a pre-isolated single-mount staging area, it hashes only reviewed regular files and rejects unexpected membership, links, unsafe types and changed identities. It never runs a payload. Separate handling is necessary for guest link records and actual platform observations. The helper cannot detect a same-device bind mount or establish the isolation of the directory handed to it.

### What the inputs can establish

For the default independent path, a fresh owner-controlled build can establish package inputs, dependency layout, isolated non-login probe results, clean marker creation and initial account-free state. Keep signing authority outside the guest and ordinary controller workspace. Real observations must be independently collected, including the loaded helpers and runtime instructions. A local signer must refuse a challenge unless it can establish the current target conditions. Never sign predicted results or merely re-sign guest assertions.

Provider history and origin can bind resource identities. They do not supply authenticated file inventories, proof that the active child has no additional mounts or credentials, or enforcement preventing changes to privileged and uid 1001 paths between measurement and use. No existing evidence connects the build to those live properties. In particular, the reviewed build alone cannot supply fresh child facts. The current candidate retains that stronger safety boundary. A particular attestation product, hosted service, tool login, model run or server start is not required for a source checkout. The missing input is independent evidence of unchanged effective files through the operation. If the platform cannot expose or enforce that property, a separate design decision is needed before proceeding.

### Coverage

test_ten.py generates a temporary issuer and privately pins the test policy only in memory. No verifier verdict is mocked. The mailbox test uses real local files through the integrated fork supervisor. Other cases simulate collection while retaining signature verification and all semantic checks. Temporary dependency files are actually hashed. Vendor hashes, privilege and runtime measurements are simulated observations against the unchanged production pins. The signed positive establishes verifier behavior only. No genuine template or authenticated runtime measurement has been supplied.

## Offline reproduction

In an isolated copy with network denied and empty temporary HOME and TMPDIR, run python3 -IB separately on test.py, test_draft.py, test_image_evidence.py and test_ten.py. Run the existing local Orca plugin types, validate, inspect, check and test commands against the copy with --json. Use cached TypeScript 5.9.3 with --noEmit and again with -p .github/tsconfig.ci.json --noEmit. Skip the download-capable npx wrapper. Tests simulate issuer, control plane, paid action and guest effects. Legacy tests isolate previous protections with scoped mocks. Keep this copy outside active lookup paths. Rollback is discarding the isolated copy.
