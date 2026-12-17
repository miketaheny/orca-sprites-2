// Synthetic CLI. No credentials, network providers or real Fly executable.
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const net = require("node:net");
const [verb, arg, next] = process.argv.slice(3);
const mode = fs.readFileSync("mode", "utf8");
fs.appendFileSync(
  "calls",
  JSON.stringify([process.pid, ...process.argv.slice(3)]) + "\n",
);
const base = {
  id: "base-id",
  organization: "example",
  name: "arbitrary",
  status: "cold",
};
const child = { ...base, name: "child", id: "child-id" };
const checkpoint = "example-checkpoint";
const origin = { checkpoint_id: checkpoint, source_compute_ref: "base-ref" };
const receipt = {
  name: child.name,
  organization: child.organization,
  ref: "child-ref",
  rootfs_volume_id: "volume-b",
  fork_origin: origin,
};
function respond(value) {
  console.log(JSON.stringify(value));
}
function hang() {
  process.on("SIGTERM", () => {});
  const listener = net.createServer();
  listener.listen(0, "127.0.0.1", () =>
    fs.writeFileSync(
      "ready",
      JSON.stringify([process.pid, listener.address().port]),
    ),
  );
}
switch (verb) {
  case "helper":
    hang();
    break;
  case "list":
    respond({
      org: { name: "example", running: 0 },
      sprites:
        next === base.name ? [base] : fs.existsSync("created") ? [child] : [],
    });
    break;
  case "create":
    fs.writeFileSync("created", "");
    if (mode === "error") process.exit(1);
    if (mode === "timeout") hang();
    else respond(child);
    break;
  case "checkpoint":
    respond({ sprite: base.name, checkpoint });
    break;
  case "fork":
    fs.writeFileSync("created", "");
    respond({
      source: base.name,
      checkpoint,
      sprite_name: child.name,
      sprite: receipt,
    });
    break;
  case "api": {
    const target = process.argv[6];
    if (mode === "close" || mode === "deactivate") {
      fs.writeFileSync(process.env.TMPDIR + "/temporary", "synthetic");
      spawn(process.execPath, [__filename, "sprites", "helper"], {
        stdio: "inherit",
      });
    } else if (target === "/v1/sprites/arbitrary")
      respond({ ...base, ref: "base-ref", rootfs_volume_id: "volume-a" });
    else if (target === "/v1/sprites/child")
      respond({
        ...child,
        ...receipt,
        ...(mode === "wrong-origin"
          ? { fork_origin: { ...origin, source_compute_ref: "other" } }
          : {}),
        ...(mode === "wrong-volume" ? { rootfs_volume_id: "other" } : {}),
      });
    else process.exit(2);
    break;
  }
  case "info":
    respond({ ...child, id: mode === "replaced" ? "replacement" : child.id });
    break;
  case "config":
    if (arg === "update") fs.writeFileSync("updated", "");
    respond({
      sprite: "child",
      url_auth: "sprite",
      private_access: "admins",
      labels: [],
      required_labels: [],
      resources: { auto_idle: fs.existsSync("updated"), ephemeral_disk: false },
    });
    break;
  default:
    process.exit(2);
}
