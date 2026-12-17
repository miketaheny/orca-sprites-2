import {
  atom,
  read,
  set,
  plugin,
  Button,
  Card,
  Input,
  Row,
  Stack,
  Text,
  Heading,
} from "orca";
import { problem, type Request } from "./protocol";
const draft = atom("draft", {
  org: "",
  name: "",
  source: "",
  image: "",
  checkpoint: "",
  action: "",
  mode: "",
});
const busy = atom("busy", false);
const result = atom("result", "");
async function submit(r: Request) {
  if (read(busy) || problem(r)) return;
  set(busy, true);
  set(result, "");
  try {
    set(result, await plugin.request("provision", r, { timeoutMs: 115000 }));
  } catch {
    set(result, "Outcome unknown. Check Fly before any further action.");
  } finally {
    set(busy, false);
  }
}
export default function Panel() {
  const d = read(draft),
    locked = read(busy);
  function change(key: keyof typeof d, value: string) {
    if (!read(busy)) {
      set(result, "");
      set(draft, { ...read(draft), [key]: value });
    }
  }
  const choice = (key: "action" | "mode", value: string, label: string) => (
    <Button
      variant={d[key] === value ? "solid" : "outline"}
      disabled={locked}
      onPress={() => change(key, value)}
    >
      {label}
    </Button>
  );
  const field = (key: keyof typeof d, label: string, placeholder = "") => (
    <Input
      label={label}
      placeholder={placeholder}
      disabled={locked}
      value={d[key]}
      onChange={(v) => change(key, v)}
    />
  );
  const { org, name, source, image, action, mode } = d;
  const request: Request =
    action === "create"
      ? { org, name, action, image }
      : {
          org,
          name,
          source,
          action: "fork",
          mode: mode === "current" ? "current" : "existing",
          checkpoint: mode === "existing" ? d.checkpoint : "",
        };
  const error = problem(request);
  return (
    <Stack>
      <Heading>Moonpool</Heading>
      <Row wrap>
        {choice("action", "create", "Create a Sprite")}
        {choice("action", "fork", "Fork an existing Sprite")}
      </Row>
      {action ? (
        <Card>
          <Stack>
            {field("org", "Fly organization", "Organization slug")}
            {action === "fork" ? (
              <Stack>
                {field("source", "Source Sprite")}
                <Row wrap>
                  {choice("mode", "existing", "Existing checkpoint")}
                  {choice("mode", "current", "Current state")}
                </Row>
                {mode === "existing"
                  ? field("checkpoint", "Checkpoint ID", "v3")
                  : null}
                {mode === "current" ? (
                  <Text tone="warning">
                    Fly will add a new checkpoint to the source first. It may
                    remain even if the fork fails.
                  </Text>
                ) : null}
                <Text>
                  Copies files, services and settings. Review sensitive state
                  before use.
                </Text>
              </Stack>
            ) : (
              field("image", "Image (optional)", "Fly default")
            )}
            {field("name", "New Sprite name")}
            <Text>
              Fly may charge for this Sprite. Moonpool checks auto-idle and
              enables it only on the new Sprite if needed.
            </Text>
            {error ? <Text muted>{error}</Text> : null}
            <Button
              variant="solid"
              disabled={locked || !!error}
              onPress={() => submit(request)}
            >
              {locked
                ? "Working…"
                : action === "create"
                  ? "Create Sprite"
                  : mode === "current"
                    ? "Checkpoint and fork"
                    : "Fork Sprite"}
            </Button>
            {read(result) ? <Text>{read(result)}</Text> : null}
          </Stack>
        </Card>
      ) : (
        <Text>Start fresh or copy a Sprite from a checkpoint.</Text>
      )}
      <Card title="Automatic sleep">
        <Text>
          Use local Orca without a saved remote link. Connect only on demand.
          SSH can keep a Sprite awake. Disconnect after traffic and all agent
          work finish, including agents waiting for input. Turning off reconnect
          on launch leaves an open connection active.
        </Text>
      </Card>
    </Stack>
  );
}
