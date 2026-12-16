# Verification and release gates

## Offline evidence

Run `bash test.sh` from a trusted checkout. Requires Orca CLI, Node, npm and Python. The script regenerates ignored types, validates and inspects the manifest, renders the panel, runs Orca tests and typechecks via TypeScript 5.9.3. npm may fetch the compiler. No guest is contacted.

On macOS with Orca 1.4.310+ and Python 3.9+, 21 Python tests (`test.py`) and 11 Orca panel/worker tests (`src/panel.test.tsx`) pass with zero `orca plugin check` issues or warnings, and GitHub Actions CI runs offline Python tests and TypeScript typechecking on both `macos-latest` and `ubuntu-latest`. Tests use synthetic Fly data, real detached processes and local Git. They cover a duplicate race, stale confirmation, simulated long silence, observer loss and result recovery, identity mismatch, macOS/Linux client parsing (including long-path truncation) and owned-PID exclusion, preview metadata, empty/partial usage, overlap, approval waits, pre-flight vs post-submission failures, `SIGTERM` supervisor cleanup, output filtering, shared clean-base isolation, fork linkage, and Git bundle transfer guards. A historical start timestamp simulates elapsed time. No overnight run occurred. CLI help and source checked with Fly 0.5.35 and the public 2026-12-01 API schema. Linux and minimum-version compatibility need live verification.

## Live pilot · partial acceptance

On macOS, the installed 0.2.0 worker at commit `4a848ba` remained enabled. Orca restricts CLI panel requests to development plugins. A temporary harness used the exact Python runner from that commit with private configuration, a dedicated journal and Fly 0.5.35. The pilot used authenticated access and disconnected shared hosts. No UI button, model, interactive approval or production data was involved.

- A shell function stood in for Codex inside the guest command. It slept silently for 1,860 seconds and required a synthetic approval marker written during the wait. The launching process exited. The same non-TTY Fly session was active after 1,816 seconds. The journal recorded success after 1,861 seconds.
- A concurrent Git check succeeded in under one second. For another check, the harness dropped the observer after guest completion but before its final journal write. The runner reported unknown, rejected a duplicate and recovered the original result by ID. All three result files and the elapsed-time marker survived automatic suspension and wake.
- Control-plane sampling showed running at 17.8 seconds after the long job and suspended by 42.8 seconds. One intervening metadata read timed out. A separate loopback HTTP listener answered one guest-local request. After the client closed, the target was running at 28.9 seconds and suspended by 34.3 seconds. The socket was still listening after wake. The authenticated native endpoint had no configured process or observed listening socket, so native preview traffic remains unverified.
- After removing the isolated fixtures, the target was running at 28.2 seconds and suspended by 33.7 seconds with no active sessions on recheck. No forced stop or shared disconnect was used. Fly revised the reading from 18.56 to 18.66 CPU seconds for the 34-minute 15-second observation window, marked partial. Billing reconciliation remains open.
- The installed runner warned on repeated running observations but missed the long-path Fly client. The source correction detected that client during the same test and warned after 15 minutes. It has only been tested from source.

## Remaining live gates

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
