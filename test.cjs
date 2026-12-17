const { test } = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, rmSync, readdirSync } = require("node:fs");
const { tmpdir } = require("node:os");
const compiled = process.argv[2];
const activate = require(compiled + "/worker.js").default;
const org = "example";
const create = { action: "create", org, name: "child", image: "" };
const fork = {
  action: "fork",
  org,
  name: "child",
  source: "arbitrary",
  mode: "existing",
  checkpoint: "v13",
};
const current = { ...fork, mode: "current", checkpoint: "" };
const source = { organization: org, name: fork.source, id: "s" };
const child = { organization: org, name: "child", id: "c" };
function fixture(t, options = {}) {
  const home = mkdtempSync(tmpdir() + "/moonpool-");
  t.after(() => rmSync(home, { recursive: true, force: true }));
  t.mock.method(require("node:os"), "homedir", () => home);
  const calls = [];
  let created = false,
    idle = options.idle ?? true;
  function reply([verb, arg, ...args]) {
    switch (verb) {
      case "list": {
        const target = args[0];
        return {
          org: { name: options.org || org },
          sprites:
            target === source.name
              ? [source]
              : created || options.taken
                ? [{ ...child, id: options.replacement || child.id }]
                : [],
        };
      }
      case "create":
        created = true;
        return child;
      case "checkpoint":
        return { sprite: source.name, checkpoint: "v14" };
      case "fork":
        created = true;
        return {
          source: source.name,
          checkpoint: args[1],
          sprite_name: child.name,
          sprite: options.result || child,
        };
      case "config":
        if (arg === "update" && !options.unchanged) idle = true;
        return { sprite: child.name, resources: { auto_idle: idle } };
      default:
        throw Error("Unexpected command");
    }
  }
  t.mock.method(require("node:child_process"), "spawn", (cmd, argv, opts) => {
    assert.equal(cmd, "fly");
    assert.equal(opts.env.SPRITE_TOKEN, undefined);
    assert.equal(opts.cwd, home + "/.moonpool-reservations");
    assert.equal(argv[0], "sprites");
    assert.deepEqual(argv.slice(-3), ["--org", org, "--json"]);
    const args = argv.slice(1, -3);
    calls.push(args);
    const result = reply(args);
    const proc = new (require("node:events").EventEmitter)();
    proc.stdout = new (require("node:stream").PassThrough)();
    queueMicrotask(() => {
      proc.stdout.end(JSON.stringify(result));
      proc.emit("close", options.fail === args[0] ? 1 : 0);
    });
    return proc;
  });
  let send;
  activate({
    panels: {
      handle: (key, fn) => {
        assert.equal(key, "provision");
        send = (r) => fn(r, { signal: new AbortController().signal });
      },
    },
  });
  return {
    send,
    calls,
    writes: () =>
      calls.filter(
        ([cmd, arg]) =>
          cmd !== "list" && (cmd !== "config" || arg === "update"),
      ),
    locks: () => readdirSync(home + "/.moonpool-reservations"),
  };
}
for (const image of [
  "",
  "registry.example:5000/team/base:stable",
  "repo/base@sha256:" + "a".repeat(64),
]) {
  test("native create " + image, async (t) => {
    const f = fixture(t);
    assert.match(await f.send({ ...create, image }), /verified/);
    assert.deepEqual(f.writes(), [
      [
        "create",
        "child",
        "--skip-console",
        ...(image ? ["--image", image] : []),
      ],
    ]);
    assert.deepEqual(f.locks(), []);
  });
}
for (const request of [fork, current]) {
  test(request.mode + " checkpoint, inherited idle disabled", async (t) => {
    const f = fixture(t, { idle: false });
    assert.match(await f.send(request), /verified/);
    assert.deepEqual(f.writes(), [
      ...(request === current
        ? [["checkpoint", "create", "--sprite", "arbitrary"]]
        : []),
      [
        "fork",
        "arbitrary",
        "--checkpoint",
        request.checkpoint || "v14",
        "--name",
        "child",
      ],
      ["config", "update", "child", "--auto-idle"],
    ]);
    assert.equal(
      f.calls.filter(([cmd, arg]) => cmd === "config" && arg === "child")
        .length,
      2,
    );
  });
}
for (const options of [
  { replacement: "other" },
  { result: { name: "child" } },
  { result: { ...child, id: "s" } },
  { result: { ...child, organization: "other" } },
  { fail: "fork" },
  { fail: "checkpoint" },
  { idle: "false" },
  { fail: "config" },
]) {
  test("uncertain " + JSON.stringify(options), async (t) => {
    const f = fixture(t, { idle: false, ...options });
    assert.match(await f.send(current), /uncertain/);
    assert.ok(!f.writes().some(([cmd]) => cmd === "config"));
    const count = f.calls.length;
    assert.match(await f.send(current), /locked/);
    assert.equal(f.calls.length, count);
  });
}
test("failed correction is never reported as verified", async (t) => {
  const f = fixture(t, { idle: false, unchanged: true });
  assert.match(await f.send(create), /update uncertain/);
  assert.equal(f.writes().length, 2);
});
test("no retry after lost create response", async (t) => {
  const f = fixture(t, { fail: "create" });
  assert.match(await f.send(create), /Create uncertain/);
  assert.match(await f.send(create), /locked/);
  assert.equal(f.writes().length, 1);
});
for (const options of [{ org: "other" }, { taken: true }])
  test("reject conflict " + JSON.stringify(options), async (t) => {
    const f = fixture(t, options);
    await f.send(current);
    assert.deepEqual(f.writes(), []);
    assert.deepEqual(f.locks(), []);
  });
test("reject ambiguous or unsafe input before Fly", async (t) => {
  const f = fixture(t);
  for (const request of [
    { ...create, image: "foo:latest" },
    { ...fork, checkpoint: "" },
    { ...current, checkpoint: "v1" },
    { ...fork, source: "child" },
    { ...create, name: "--flag" },
    { ...fork, org: "../" },
  ])
    await f.send(request);
  assert.deepEqual(f.calls, []);
});
test("concurrent submits cannot duplicate a source snapshot", async (t) => {
  const f = fixture(t);
  const [first, second] = await Promise.all([f.send(current), f.send(current)]);
  assert.match(first, /verified/);
  assert.match(second, /locked/);
  assert.equal(f.writes().length, 2);
});
test("no background work or inherited workspace bindings", async (t) => {
  const f = fixture(t);
  const manifest = require("./orca-plugin.json");
  assert.deepEqual(Object.keys(manifest.contributes), ["panels"]);
  assert.deepEqual(manifest.capabilities, []);
  assert.deepEqual(f.calls, []);
  await f.send(create);
  const calls = f.calls.slice();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(f.calls, calls);
  assert.deepEqual(
    calls.map((args) => args[0]),
    ["list", "create", "list", "config", "list"],
  );
});
test("idle listener, active traffic and quiet concurrent sessions survive a panel action", async (t) => {
  const net = require("node:net");
  const { once } = require("node:events");
  const f = fixture(t);
  const peers = new Set();
  const listener = net.createServer((socket) => {
    peers.add(socket);
    socket.pipe(socket);
  });
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  t.after(() => {
    for (const socket of peers) socket.destroy();
    listener.close();
  });
  assert.equal(f.calls.length, 0);
  async function connect() {
    const socket = net.createConnection(listener.address().port, "127.0.0.1");
    t.after(() => socket.destroy());
    await once(socket, "connect");
    return socket;
  }
  const [traffic, waiting, quiet] = await Promise.all([
    connect(),
    connect(),
    connect(),
  ]);
  const response = once(traffic, "data");
  traffic.write("busy");
  await f.send(fork);
  assert.equal(String((await response)[0]), "busy");
  for (const socket of [waiting, quiet]) {
    const reply = once(socket, "data");
    socket.write("resume");
    assert.equal(String((await reply)[0]), "resume");
  }
  assert.ok(listener.listening);
  assert.deepEqual(f.writes(), [
    ["fork", "arbitrary", "--checkpoint", "v13", "--name", "child"],
  ]);
});

test("directory artwork and accessible cover match the preview", () => {
  const { readFileSync, statSync } = require("node:fs");
  const { icon, cover } = require("./orca-plugin.json");
  assert.equal(icon, "assets/Moonpool-icon.webp");
  assert.equal(cover.path, "assets/Moonpool-cover.webp");
  assert.ok(statSync(icon).size <= 256 * 1024);
  assert.ok(statSync(cover.path).size <= 1024 * 1024);
  assert.match(cover.alt, /Create or fork a Fly Sprite in Orca/);
  const readme = readFileSync("README.md", "utf8");
  assert.ok(readme.includes(`![${cover.alt}](${cover.path})`));
});
