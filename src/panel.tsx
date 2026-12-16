import {
  atom,
  Badge,
  Button,
  Card,
  Code,
  Heading,
  plugin,
  read,
  RelativeTime,
  Row,
  set,
  Spinner,
  Stack,
  Text,
  type PanelContext,
  type Tone,
} from "orca";
import type { Snapshot } from "./protocol";

export const REQUEST_TIMEOUT_MS = 60000;

const data = atom<Snapshot | null>("data", null);
const pending = atom("pending", "");
const busy = atom("busy", false);
const failed = atom("failed", false);

const labels: Record<string, string> = {
  review: "Codex read-only review",
  build: "Codex · run TASK.md",
  check: "Verify guest Git",
  checkpoint: "Create checkpoint",
  fork: "Fork clean base",
  transfer: "Send Git range",
};

const confirmDetails: Record<string, string> = {
  review:
    "Wakes this Sprite if idle and incurs Fly charges. Codex runs read-only and sends repository context to the configured model.",
  build:
    "Wakes this Sprite if idle and incurs Fly charges. Codex runs with workspace-write access against TASK.md and sends repository context to the configured model.",
  check:
    "Wakes this Sprite if idle and incurs Fly charges. Runs git fsck against ~/project without sending code to a model.",
  checkpoint:
    "Creates a persistent Fly checkpoint of the Sprite disk. Checkpoints capture sensitive disk state; coordinate with all users first.",
  fork:
    "Creates a new billable Sprite from the pinned clean-base checkpoint, writes a fresh guest identity and project directory, and applies any configured Tailscale settings.",
  transfer:
    "Wakes this Sprite if idle and uploads the configured local Git range (including unpushed commits) to refs/sprites/<tip> without checking it out.",
};

function stateTone(state: string): Tone {
  switch (state) {
    case "warm":
      return "success";
    case "running":
    case "starting":
    case "suspending":
      return "accent";
    case "unknown":
      return "warning";
    default:
      return "neutral";
  }
}

function rowTone(state: string): Tone {
  switch (state) {
    case "success":
      return "success";
    case "failed":
      return "danger";
    case "running":
      return "accent";
    case "unknown":
      return "warning";
    default:
      return "neutral";
  }
}

let seq = 0;
let latest = 0;
let inFlight = 0;
let refreshQueued = false;
let mounted = false;

async function refresh(action = "local") {
  if (read(busy)) {
    if (action === "local") refreshQueued = true;
    return;
  }
  const id = ++seq;
  latest = id;
  inFlight = id;
  set(busy, true);
  set(pending, "");
  const revision = read(data)?.revision;
  try {
    const next = await plugin.request(
      "inspect",
      revision ? { action, revision } : { action },
      { timeoutMs: REQUEST_TIMEOUT_MS },
    );
    if (!mounted || latest !== id) return;
    set(data, next);
    set(failed, false);
  } catch {
    if (!mounted || latest !== id) return;
    if (action !== "observe") {
      set(data, null);
    }
    set(failed, true);
  } finally {
    if (mounted && inFlight === id) {
      inFlight = 0;
      set(busy, false);
      if (refreshQueued) {
        refreshQueued = false;
        void refresh("local");
      }
    }
  }
}

export function setup(ctx: PanelContext) {
  seq = 0;
  latest = 0;
  inFlight = 0;
  refreshQueued = false;
  mounted = true;

  ctx.subscriptions.push({
    dispose() {
      mounted = false;
      latest = ++seq;
      inFlight = 0;
      refreshQueued = false;
    },
  });

  ctx.subscriptions.push(
    plugin.on("changed", (ev) => {
      if (!mounted) return;
      if (ev?.snapshot && !ev.refresh) {
        latest = ++seq;
        set(pending, "");
        if (read(busy)) {
          refreshQueued = true;
        } else {
          set(data, ev.snapshot);
          set(failed, false);
        }
        return;
      }
      if (ev?.clear && !ev.refresh) {
        latest = ++seq;
        set(pending, "");
        set(data, null);
        set(failed, Boolean(ev.failed));
        return;
      }
      latest = ++seq;
      set(pending, "");
      set(data, null);
      set(failed, false);
      if (read(busy)) {
        refreshQueued = true;
      } else {
        void refresh("local");
      }
    }),
  );

  void refresh("local");
}

export default function Panel() {
  const s = read(data);
  const choice = read(pending);
  const isBusy = read(busy);
  return (
    <Stack gap="md">
      <Heading>{s?.title ?? "Sprites 2"}</Heading>
      <Row wrap align="center">
        <Button disabled={isBusy} onPress={() => void refresh("local")}>
          Local jobs
        </Button>
        <Button disabled={isBusy} onPress={() => void refresh("observe")}>
          Refresh Fly
        </Button>
        {isBusy && <Spinner label="Working…" />}
      </Row>
      {read(failed) && (
        <Text tone="warning">
          Unavailable or action uncertain. Check workspace mapping, Fly version
          and local jobs before any retry.
        </Text>
      )}
      {s && (
        <Stack gap="sm">
          <Row wrap align="center">
            <Badge tone={stateTone(s.state)}>{s.state}</Badge>
            {s.at ? (
              <Text>
                Last read <RelativeTime at={s.at} />
              </Text>
            ) : (
              <Text>No Fly observation</Text>
            )}
          </Row>
          {s.hints.map((hint, i) => (
            <Text key={String(i)}>{hint}</Text>
          ))}
          <Text muted>
            Other clients and holds unknown. Check SSH, preview traffic, polling
            and hot reload before expecting sleep.
          </Text>
          <Heading>Jobs and operations</Heading>
          {!s.rows.length && <Text>No local records</Text>}
          {s.rows.map((r) => (
            <Card key={r.key}>
              <Stack gap="xs">
                <Row wrap align="center">
                  <Badge tone={rowTone(r.state)}>{r.state}</Badge>
                  <Text weight="semibold">{r.kind}</Text>
                </Row>
                <Code>{r.key}</Code>
                <Text>
                  Started <RelativeTime at={r.at} />
                </Text>
                {r.ended ? (
                  <Text>
                    Ended <RelativeTime at={r.ended} />
                  </Text>
                ) : null}
                {r.checkpoint ? (
                  <Text>Checkpoint · {r.checkpoint}</Text>
                ) : null}
                {r.child ? <Text>Child · {r.child}</Text> : null}
                {r.state === "unknown" && (
                  <Text tone="warning">
                    May still be active. Reconcile before retrying.
                  </Text>
                )}
              </Stack>
            </Card>
          ))}
          {choice ? (
            <Card>
              <Stack gap="sm">
                <Text weight="semibold">
                  {labels[choice] ??
                    "Read guest result " + choice.slice(8, 16)}
                </Text>
                <Text>
                  {confirmDetails[choice] ??
                    "Wakes this Sprite if idle to read the existing guest result marker for this job without starting a new job."}
                </Text>
                <Row wrap>
                  <Button
                    disabled={isBusy}
                    tone="accent"
                    onPress={() => void refresh(choice)}
                  >
                    Confirm action
                  </Button>
                  <Button
                    disabled={isBusy}
                    variant="outline"
                    onPress={() => set(pending, "")}
                  >
                    Cancel
                  </Button>
                </Row>
              </Stack>
            </Card>
          ) : (
            s.options.map((k) => (
              <Button
                key={k}
                disabled={isBusy}
                onPress={() => set(pending, k)}
              >
                {labels[k] ?? "Recover " + k.slice(8, 16)}
              </Button>
            ))
          )}
        </Stack>
      )}
    </Stack>
  );
}
