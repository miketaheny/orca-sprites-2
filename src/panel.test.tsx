import { assert, mount, mockHost, test } from "orca/testing";
import * as panel from "./panel";
for (const action of ["Create a Sprite", "Fork an existing Sprite"]) {
  test(action + " only writes on submit", async () => {
    let calls = 0;
    const view = await mount(panel, {
      host: mockHost({
        requests: {
          provision: (r) => {
            calls++;
            return "Verified " + r.name;
          },
        },
      }),
    });
    await view.press({ text: action });
    await view.type({ label: "Fly organization" }, "example");
    await view.type({ label: "New Sprite name" }, "child");
    const fork = action.startsWith("Fork");
    if (fork) {
      await view.type({ label: "Source Sprite" }, "arbitrary");
      await view.press({ text: "Existing checkpoint" });
      await view.type({ label: "Checkpoint ID" }, "v4");
      await view.press({ text: "Current state" });
      assert.ok(view.find({ text: /add a new checkpoint/ }));
    }
    assert.equal(calls, 0);
    await view.press({ text: fork ? "Checkpoint and fork" : "Create Sprite" });
    assert.equal(calls, 1);
    assert.ok(view.find({ text: "Verified child" }));
    assert.deepEqual(view.warnings, []);
    await view.unmount();
  });
}

import { mountWorker } from "orca/testing";
import * as worker from "./worker";
test("activation, focus changes and teardown are passive", async () => {
  const w = await mountWorker(worker);
  await assert.rejects(
    w.emit("workspace.changed", { context: null }),
    /never arrives/,
  );
  assert.deepEqual(w.posts, []);
  assert.deepEqual(w.logs, []);
  assert.equal(
    await w.request("provision", {
      org: "",
      name: "",
      action: "create",
      image: "",
    }),
    "Enter the Fly organization slug.",
  );
  await w.deactivate();
});
