import { assert, mount, mockHost, test, mountWorker } from "orca/testing";
import * as panel from "./panel";
import * as worker from "./worker";
import { sample } from "./sample";
test("confirmation binds revision and lost response does not retry", async () => {
  const calls: string[] = [];
  const host = mockHost({
    requests: {
      inspect: (input) => {
        calls.push(input.action);
        if (input.action === "review") {
          assert.equal(input.revision, "first");
          throw Error("dropped");
        }
        return sample;
      },
    },
  });
  const view = await mount(panel, { host });
  assert.ok(view.find({ text: "unknown" }));
  await view.press({ text: "Codex read-only review" });
  assert.deepEqual(calls, ["local"]);
  await view.press({ text: "Confirm action" });
  await view.press({ text: "Local jobs" });
  assert.deepEqual(calls, ["local", "review", "local"]);
  assert.deepEqual(view.errors, []);
  assert.deepEqual(view.warnings, []);
  await view.unmount();
});
test("missing workspace cannot launch", async () => {
  const w = await mountWorker(worker);
  let refused = false;
  try {
    await w.request("inspect", { action: "build" });
  } catch {
    refused = true;
  }
  assert.ok(refused);
  await w.deactivate();
});
test("quiet chat and approval wait count even without live PTY", () => {
  const agents = [
    { state: "waiting" },
    { state: "blocked" },
    { state: "working" },
    { state: "done" },
  ];
  assert.equal(
    worker.agentHint(agents, 0),
    "3 possible agents including approvals · 0 terminals",
  );
});
