# Verification and release gates

## Offline evidence

Run `bash test.sh` from a trusted checkout. Requires Orca CLI, Node, npm and Python. The script regenerates ignored types, validates and inspects the manifest, renders the panel, runs Orca tests and typechecks via TypeScript 5.9.3. npm may fetch the compiler. No guest is contacted.

On macOS with Orca 1.4.310 and Python 3.9, 12 Python and 3 Orca tests passed. The panel check reported no issues or warnings. Tests use synthetic Fly data, real detached processes and local Git. They cover a duplicate race, stale confirmation, simulated long silence, observer loss and result recovery, identity mismatch, client age, preview metadata, partial usage, overlap, approval waits, failures, output filtering, fork linkage and unpushed work. A historical start timestamp simulates elapsed time. No overnight run occurred. CLI help and source checked with Fly 0.5.35 and the public 2026-12-01 API schema. Linux and minimum-version compatibility need live verification.

## Live matrix · all pending

Use an isolated authorized organization, spending limits, synthetic data, separate reviewed workspaces and a private clean checkpoint. Approve plugin access and billable work separately. Record sanitized observations, elapsed time, identifiers by pseudonym and outcomes only.

| Exercise | Required result |
| --- | --- |
| Install and restart on each platform | Permissions match, status follows focus, mapping survives restart, wrong ID blocks |
| Inspect a sleeping target and authenticated named preview | Reads never wake it, service alone permits idle, traffic is distinguishable |
| Git, Codex and overnight quiet work | No auto-forward or silence cutoff, report and disk persist, idle returns after final client |
| Approval, native chat, PTY and overlapping clients | Other work remains intact, stale shared client warning after 15 minutes, no lease or connection changes |
| Close panel, interrupt network and kill observer | Recover same result or remain unknown, no duplicate job |
| Race checkpoints and fork requests | Single owned operation, correct checkpoint, unique child identity, failed setup preserves disk |
| Transfer and optional private networking | Only selected range imported, no credential forwarding, private ACL and unique device verified |
| Compare usage to Fly | Units, period, partial data and configured CPU estimate distinguishable from invoice |

Before listing, resolve failures, review permissions and privacy, repeat tests from packaged source and confirm the intended GitHub owner and approved version. With separate publication authorization tag that exact commit as v followed by the manifest version, push the tag, add the orca-plugin repository topic and inspect the directory listing at onorca.dev/plugins under the repository owner and name. No listing has been requested by this code.
