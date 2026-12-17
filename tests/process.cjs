const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const cp = require("node:child_process");
const net = require("node:net");
const { once, getEventListeners } = require("node:events");
const { setTimeout: pause } = require("node:timers/promises");
const worker = require(process.argv[2] + "/worker.js");
const spawn = cp.spawn;
const cli = __dirname + "/fly.cjs";
const resources = () =>
  process
    .getActiveResourcesInfo()
    .filter((x) => /Process|Timeout|TCP|PipeWrap/.test(x))
    .sort();
async function waitFor(ok) {
  for (let i = 0; i < 200; i++) {
    if (ok()) return;
    await pause(15);
  }
  assert.fail("condition timed out");
}
async function assertReleased(port) {
  const server = net.createServer().listen(port, "127.0.0.1");
  await once(server, "listening");
  server.close();
  await once(server, "close");
}
for (const mode of [
  "create",
  "fork",
  "wrong-volume",
  "wrong-origin",
  "replaced",
  "error",
  "timeout",
  "close",
  "deactivate",
]) {
  test("packaged Fly adapter / " + mode, async (t) => {
    const home = fs.mkdtempSync(os.tmpdir() + "/moonpool-adapter-");
    const root = home + "/.moonpool-reservations";
    fs.mkdirSync(root);
    fs.writeFileSync(root + "/mode", mode);
    t.after(() => fs.rmSync(home, { recursive: true, force: true }));
    t.mock.method(os, "homedir", () => home);
    // Keep all adapter options and real child handles. Resolve only to the fake.
    t.mock.method(cp, "spawn", (exe, args, options) => {
      assert.equal(exe, "fly");
      assert.equal(args[0], "sprites");
      assert.equal(options.env.HOME, home);
      assert.equal(options.env.SPRITE_TOKEN, undefined);
      assert.equal(options.detached, true);
      if (args[1] === "api")
        assert.deepEqual(args.slice(2, 4), ["--org", "example"]);
      else assert.deepEqual(args.slice(-3), ["--org", "example", "--json"]);
      return spawn(process.execPath, [cli, ...args], options);
    });
    const controller = new AbortController();
    let submit;
    worker.default({ panels: { handle: (_, fn) => (submit = fn) } });
    const jobs = [];
    if (mode === "close") {
      for (let i = 0; i < 2; i++) {
        const job = spawn(
          process.execPath,
          ["-e", "process.stdin.pipe(process.stdout)"],
          { stdio: ["pipe", "pipe", "ignore"] },
        );
        jobs.push(job);
        t.after(async () => {
          if (job.exitCode === null && job.signalCode === null) {
            const closed = once(job, "close");
            job.kill();
            await closed;
          }
        });
        await once(job, "spawn");
      }
    }
    // Let the previous test’s close callbacks release their libuv handles.
    await new Promise((resolve) => setImmediate(() => setImmediate(resolve)));
    const before = resources();
    if (mode === "timeout") {
      const schedule = global.setTimeout;
      t.mock.method(global, "setTimeout", (fn, ms, ...args) =>
        schedule(fn, ms > 90000 ? 800 : ms, ...args),
      );
    }
    const isCreate = ["create", "error", "timeout"].includes(mode);
    const request = {
      org: "example",
      name: "child",
      ...(isCreate
        ? { action: "create", image: "" }
        : {
            action: "fork",
            source: "arbitrary",
            mode: "current",
            checkpoint: "",
          }),
    };
    const work = submit(request, { signal: controller.signal });
    if (mode === "close" || mode === "deactivate") {
      await waitFor(() => fs.existsSync(root + "/ready"));
      if (mode === "close") controller.abort();
      else await worker.deactivate();
    }
    const result = await work;
    const success = ["create", "fork"].includes(mode);
    assert.match(result, success ? /Auto-idle verified/ : /uncertain/);
    const calls = fs
      .readFileSync(root + "/calls", "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    assert.equal(
      calls.filter(([, v]) => v === (isCreate ? "create" : "fork")).length,
      1,
    );
    assert.equal(
      calls.filter(([, v, arg]) => v === "config" && arg === "update").length,
      success ? 1 : 0,
    );
    if (success)
      assert.equal(
        calls.filter(([, v, arg]) => v === "config" && arg === "child").length,
        2,
      );
    if (mode === "fork")
      assert.equal(calls.filter(([, v]) => v === "info").length, 1);
    if (["close", "timeout", "deactivate"].includes(mode)) {
      const [pid, port] = JSON.parse(fs.readFileSync(root + "/ready"));
      assert.ok(calls.some(([id]) => id === pid));
      await assertReleased(port);
    }
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
    assert.ok(!fs.readdirSync(root).some((s) => s.startsWith("read-")));
    assert.equal(fs.existsSync(root + "/example.child"), !success);
    await waitFor(() =>
      calls.every(([pid]) => {
        try {
          process.kill(pid, 0);
          return false;
        } catch (e) {
          return e.code === "ESRCH";
        }
      }),
    );
    await waitFor(() => JSON.stringify(resources()) === JSON.stringify(before));
    for (const job of jobs) {
      const reply = once(job.stdout, "data");
      job.stdin.write("continue");
      assert.equal(String((await reply)[0]), "continue");
    }
  });
}
