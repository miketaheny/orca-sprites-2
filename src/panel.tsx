import {
  atom,
  Badge,
  Button,
  Card,
  Heading,
  plugin,
  read,
  RelativeTime,
  Row,
  set,
  Stack,
  Text,
  type PanelContext,
} from "orca";
import type { Snapshot } from "./protocol";

const data = atom<Snapshot | null>(null);
const pending = atom("");
const busy = atom(false);
const failed = atom(false);
const labels: Record<string, string> = {
  review: "Codex read-only review",
  build: "Codex · run TASK.md",
  check: "Verify guest Git",
  checkpoint: "Create checkpoint",
  fork: "Fork clean base",
  transfer: "Send Git range",
};
async function refresh(action = "local") {
  if (read(busy)) return;
  set(busy, true);
  set(pending, "");
  const revision = read(data)?.revision;
  try {
    set(
      data,
      await plugin.request(
        "inspect",
        revision ? { action, revision } : { action },
        { timeoutMs: 60000 },
      ),
    );
    set(failed, false);
  } catch {
    set(data, null);
    set(failed, true);
  } finally {
    set(busy, false);
  }
}

export function setup(ctx: PanelContext) {
  ctx.subscriptions.push(
    plugin.on("changed", () => {
      set(data, null);
      void refresh();
    }),
  );
  void refresh();
}

export default function Panel() {
  const s = read(data);
  const choice = read(pending);
  return (
    <Stack gap="md">
      <Heading>{s?.title ?? "Sprites 2"}</Heading>
      <Row wrap>
        <Button disabled={read(busy)} onPress={() => void refresh()}>
          Local jobs
        </Button>
        <Button disabled={read(busy)} onPress={() => void refresh("observe")}>
          Refresh Fly
        </Button>
      </Row>
      {read(failed) && (
        <Text tone="warning">
          Unavailable or action uncertain. Check workspace mapping, Fly version
          and local jobs before any retry.
        </Text>
      )}
      {s && (
        <Stack gap="sm">
          <Row>
            <Badge>{s.state}</Badge>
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
                <Row wrap>
                  <Badge tone={r.state === "unknown" ? "warning" : "neutral"}>
                    {r.state}
                  </Badge>
                  <Text>
                    {r.kind} · {r.key.slice(0, 8)}
                  </Text>
                </Row>
                <Text>
                  Started <RelativeTime at={r.at} />
                </Text>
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
                  {labels[choice] ?? "Read guest result " + choice.slice(8, 16)}
                </Text>
                <Text>
                  This can wake or create a Sprite and incur charges. Codex
                  sends project context to the model. Build can edit files.
                  Transfers include committed history. Fork uses configured
                  private networking.
                </Text>
                <Button onPress={() => void refresh(choice)}>
                  Confirm action
                </Button>
                <Button onPress={() => set(pending, "")}>Cancel</Button>
              </Stack>
            </Card>
          ) : (
            s.options.map((k) => (
              <Button
                key={k}
                disabled={read(busy)}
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
