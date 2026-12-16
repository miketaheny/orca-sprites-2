import { assert, mount, mockHost, test, mountWorker } from "orca/testing";
import * as panel from "./panel";
import * as worker from "./worker";
import { sample } from "./sample";
import type { Snapshot } from "./protocol";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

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
  assert.ok(view.find({ text: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }));
  assert.ok(view.find({ text: "Checkpoint · v2" }));
  assert.ok(view.find({ text: "Child · sprite-child" }));
  await view.press({ text: "Codex read-only review" });
  assert.ok(view.find({ text: /Codex runs read-only/ }));
  assert.deepEqual(calls, ["local"]);
  await view.press({ text: "Confirm action" });
  await view.press({ text: "Local jobs" });
  assert.deepEqual(calls, ["local", "review", "local"]);
  assert.deepEqual(view.errors, []);
  assert.deepEqual(view.warnings, []);
  await view.unmount();
});

test("manual observe failure preserves existing data", async () => {
  let count = 0;
  const host = mockHost({
    requests: {
      inspect: (input) => {
        count++;
        if (input.action === "observe") {
          throw Error("network down");
        }
        return sample;
      },
    },
  });
  const view = await mount(panel, { host });
  assert.ok(view.find({ text: "example/project" }));
  await view.press({ text: "Refresh Fly" });
  assert.equal(count, 2);
  assert.ok(view.find({ text: /Unavailable or action uncertain/ }));
  // Existing snapshot remains visible instead of wiping to null
  assert.ok(view.find({ text: "example/project" }));
  assert.ok(view.find({ text: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }));
  await view.unmount();
});

test("changed during busy queues fresh local refresh and ignores superseded error", async () => {
  const observeGate = deferred<Snapshot>();
  const calls: string[] = [];
  const nextSample: Snapshot = {
    ...sample,
    title: "example/second",
    revision: "second",
  };
  let localCount = 0;
  const host = mockHost({
    requests: {
      inspect: (input) => {
        calls.push(input.action);
        if (input.action === "observe") {
          return observeGate.promise;
        }
        localCount++;
        return localCount === 1 ? sample : nextSample;
      },
    },
  });
  const view = await mount(panel, { host });
  assert.ok(view.find({ text: "example/project" }));
  // Start observe without awaiting settlement yet
  const pressPromise = view.press({ text: "Refresh Fly" });
  await Promise.resolve();
  // Fire changed while observe is still in flight
  const postPromise = view.post("changed", { refresh: true });
  await Promise.resolve();
  // Superseded observe now fails; its error must be ignored and queued local refresh runs
  observeGate.reject(Error("stale workspace"));
  await Promise.all([pressPromise, postPromise]);
  await view.settled();
  assert.deepEqual(calls, ["local", "observe", "local"]);
  assert.ok(view.find({ text: "example/second" }));
  assert.equal(view.find({ text: /Unavailable or action uncertain/ }), null);
  await view.unmount();
});

test("command palette snapshot event updates panel without double inspect call", async () => {
  const calls: string[] = [];
  const host = mockHost({
    requests: {
      inspect: (input) => {
        calls.push(input.action);
        return sample;
      },
    },
  });
  const view = await mount(panel, { host });
  assert.deepEqual(calls, ["local"]);
  await view.post("changed", {
    snapshot: { ...sample, title: "example/updated", state: "running" },
  });
  assert.deepEqual(calls, ["local"]);
  assert.ok(view.find({ text: "example/updated" }));
  const badge = view.find({ type: "Badge", text: "running" });
  assert.ok(badge);
  assert.equal(badge.props.tone, "accent");
  await view.unmount();
});

test("badge tones reflect state and row outcomes cleanly", async () => {
  const host = mockHost({
    requests: { inspect: () => sample },
  });
  const view = await mount(panel, { host });
  assert.equal(view.find({ type: "Badge", text: "warm" })?.props.tone, "success");
  assert.equal(view.find({ type: "Badge", text: "unknown" })?.props.tone, "warning");
  assert.equal(view.find({ type: "Badge", text: "success" })?.props.tone, "success");
  assert.equal(view.find({ type: "Badge", text: "failed" })?.props.tone, "danger");
  await view.unmount();
});

test("shows spinner and disables controls while busy", async () => {
  const gate = deferred<Snapshot>();
  let calls = 0;
  const host = mockHost({
    requests: {
      inspect: () => {
        calls++;
        return calls === 1 ? sample : gate.promise;
      },
    },
  });
  const view = await mount(panel, { host });
  assert.equal(view.find({ type: "Spinner" }), null);
  const pressPromise = view.press({ text: "Refresh Fly" });
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(view.find({ type: "Spinner" }));
  assert.equal(view.find({ type: "Button", text: "Local jobs" })?.disabled, true);
  assert.equal(view.find({ type: "Button", text: "Refresh Fly" })?.disabled, true);
  gate.resolve(sample);
  await pressPromise;
  await view.settled();
  assert.equal(view.find({ type: "Spinner" }), null);
  assert.equal(view.find({ type: "Button", text: "Local jobs" })?.disabled, false);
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

test("identity command returns workspace id or explicit error when none focused", async () => {
  const unfocused = await mountWorker(worker, {
    host: mockHost({ results: { "workspace.readContext": null } }),
  });
  await assert.rejects(
    () => unfocused.command("identity"),
    /No workspace focused/,
  );
  await unfocused.deactivate();

  const focused = await mountWorker(worker, {
    host: mockHost({
      results: {
        "workspace.readContext": {
          workspaceId: "ws-123",
          branch: "main",
          displayName: "demo",
          terminals: [],
        },
      },
    }),
  });
  assert.equal(await focused.command("identity"), "ws-123");
  await focused.deactivate();
});

test("workspace.changed silently updates status bar and warning tone when panel is closed", async () => {
  const calls: { workspace: string; action: string }[] = [];
  const fakeWorker = {
    default: worker.createActivate(async (ws, req) => {
      calls.push({ workspace: ws, action: req.action });
      if (ws === "ws-warn") {
        return sample; // has unknown row
      }
      return {
        ...sample,
        state: "warm",
        rows: [
          {
            key: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
            kind: "check",
            state: "success",
            at: 1,
          },
        ],
      };
    }),
  };

  let activeWs = "ws-warn";
  const host = mockHost({
    results: {
      "workspace.readContext": () => ({
        workspaceId: activeWs,
        branch: "main",
        displayName: activeWs,
        terminals: [],
      }),
      "agents.list": { agents: [] },
      "statusBar.update": { ok: true },
    },
  });

  const w = await mountWorker(fakeWorker, { host });
  await w.emit("workspace.changed", {
    context: {
      workspaceId: "ws-warn",
      branch: "main",
      displayName: "ws-warn",
      terminals: [],
    },
  });
  const updates1 = host.callsOf("statusBar.update") as {
    text: string;
    tone: string;
  }[];
  assert.equal(updates1.at(-1)?.text, "Last · warm · 1 open");
  assert.equal(updates1.at(-1)?.tone, "warning");

  activeWs = "ws-clean";
  await w.emit("workspace.changed", {
    context: {
      workspaceId: "ws-clean",
      branch: "main",
      displayName: "ws-clean",
      terminals: [],
    },
  });
  const updates2 = host.callsOf("statusBar.update") as {
    text: string;
    tone: string;
  }[];
  assert.equal(updates2.at(-1)?.text, "Last · warm · 0 open");
  assert.equal(updates2.at(-1)?.tone, "neutral");

  // Command palette local posts snapshot directly (not refresh: true)
  const beforeCmd = calls.length;
  await w.command("local");
  assert.equal(calls.length, beforeCmd + 1);
  assert.deepEqual(calls.at(-1), { workspace: "ws-clean", action: "local" });
  const lastPost = w.posts.at(-1);
  assert.equal(lastPost?.event, "changed");
  assert.ok((lastPost?.payload as { snapshot?: Snapshot })?.snapshot);
  assert.equal(
    (lastPost?.payload as { refresh?: boolean })?.refresh,
    undefined,
  );
  await w.deactivate();
});

test("worker logs sanitized error codes and allowlists env vars", async () => {
  const fakeWorker = {
    default: worker.createActivate(async (_ws, _req, onErrorCode) => {
      onErrorCode?.("revision_mismatch");
      throw Error("Check private configuration, identity and pending operations");
    }),
  };
  let ctx: {
    workspaceId: string;
    branch: string;
    displayName: string;
    terminals: { id: string }[];
  } | null = null;
  const host = mockHost({
    results: {
      "workspace.readContext": () => ctx,
      "statusBar.update": { ok: true },
    },
  });
  const w = await mountWorker(fakeWorker, { host });
  await new Promise((r) => setTimeout(r, 0));
  ctx = {
    workspaceId: "ws-1",
    branch: "main",
    displayName: "ws-1",
    terminals: [],
  };
  await assert.rejects(() => w.request("inspect", { action: "local" }));
  assert.deepEqual(w.logs, ["sprites-two: revision_mismatch"]);
  await w.deactivate();

  assert.equal(worker.sanitizeErrorCode("bad text\nsecret"), "runtime_failed");
  assert.equal(worker.sanitizeErrorCode("bundle_invalid"), "bundle_invalid");

  const env = worker.buildWorkerEnv(
    {
      HTTPS_PROXY: "http://proxy:8080",
      FLY_CONFIG_DIR: "/home/u/.fly",
      FLY_API_TOKEN: "secret-token",
    },
    "/home/u",
  );
  assert.equal(env.HTTPS_PROXY, "http://proxy:8080");
  assert.equal(env.FLY_CONFIG_DIR, "/home/u/.fly");
  assert.equal(env.FLY_API_TOKEN, undefined);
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

test("onboarding refuses a remote or ambiguous workspace", async () => {
  const row = { id: "ws", name: "Example", kind: "worktree" as const,
    path: "/example", branch: "main", hostId: "local" };
  for (const workspaces of [[{ ...row, hostId: "ssh:example" }], [row, row]]) {
    const host = mockHost({ results: {
      "workspace.readContext": { workspaceId: "ws", displayName: "Example", branch: "main", terminals: [] },
      "workspace.list": { workspaces, truncated: false },
      "statusBar.update": { ok: true },
    } });
    const w = await mountWorker({ default: worker.createActivate(async () => sample) }, { host });
    await assert.rejects(() => w.request("inspect", { action: "onboard" }), /verified local/);
    await w.deactivate();
  }
});

test("linked project stays local until verified and repeats without provisioning", async () => {
  const calls: string[] = [];
  const host = mockHost({ requests: { inspect: (input) => {
    calls.push(input.action);
    if (input.action === "verify") assert.equal(input.revision, "first");
    return { ...sample, existing: true, state: input.action === "verify" ? "Source ready" : "Linked" };
  } } });
  const view = await mount(panel, { host });
  assert.deepEqual(calls, ["local"]);
  await view.press({ text: "Verify existing project" });
  assert.ok(view.find({ text: "Source ready" }));
  await view.press({ text: "Verify again" });
  assert.deepEqual(calls, ["local", "verify", "verify"]);
  assert.deepEqual(view.errors, []);
  await view.unmount();
});

test("clean install explains pairing without a paid request", async () => {
  const calls: string[] = [];
  const view = await mount(panel, { host: mockHost({requests:{
    inspect: (req) => {
      calls.push(req.action);
      return {title: "Set up Moonpool", state: "Setup needed", revision: "",
        rows: [], options: [], hints: ["Pair a controller before reserving a workspace."], at: 0};
    },
  }}) });
  assert.ok(view.find({text: "python3 -IB onboarding.py controller"}));
  assert.ok(view.find({text: "python3 -IB onboarding.py headscale"}));
  await view.press({text:"Start project onboarding"});
  assert.deepEqual(calls, ["local","onboard"]);
  assert.deepEqual(view.errors, []);
  await view.unmount();
});
