import { problem, checkpointId, type Request } from "./protocol";

type Json = Record<string, any>;
export type Fly = (...args: string[]) => Promise<Json>;
function requireMatch(ok: unknown): asserts ok {
  if (!ok) throw Error("Unverified Fly response");
}
function identity(row: Json, org: string, name: string) {
  requireMatch(
    row.organization === org &&
      row.name === name &&
      typeof row.id === "string" &&
      row.id.trim(),
  );
  return row.id as string;
}
export async function provision(
  r: Request,
  run: Fly,
  reserve: () => () => void,
) {
  const invalid = problem(r);
  if (invalid) return invalid;
  const { org, name } = r;
  const fly = (...args: string[]) => run(...args, "--org", org, "--json");
  async function lookup(target: string) {
    const list = await fly("list", "--prefix", target);
    requireMatch(list.org.name === org && Array.isArray(list.sprites));
    for (const row of list.sprites)
      requireMatch(typeof row.name === "string" && row.name.startsWith(target));
    const rows = list.sprites.filter((s: Json) => s.name === target);
    requireMatch(rows.length <= 1);
    return rows.length ? identity(rows[0], org, target) : null;
  }
  let release;
  try {
    release = reserve();
  } catch {
    return "Destination locked or local storage unavailable. Check Fly and the local reservation before attempting another write.";
  }
  let stage = "";
  let from = "";
  try {
    if (await lookup(name)) return "Name already in use. Choose a new name.";
    let child: string;
    if (r.action === "create") {
      stage = "Create";
      child = identity(
        await fly(
          "create",
          name,
          "--skip-console",
          ...(r.image ? ["--image", r.image] : []),
        ),
        org,
        name,
      );
    } else {
      const source = await lookup(r.source);
      requireMatch(source);
      let cp = r.checkpoint;
      if (r.mode === "current") {
        stage = "Source checkpoint";
        const result = await fly("checkpoint", "create", "--sprite", r.source);
        requireMatch(
          result.sprite === r.source && checkpointId(result.checkpoint),
        );
        cp = result.checkpoint;
        from = " Source checkpoint " + cp + " created.";
        requireMatch(
          (await lookup(r.source)) === source && (await lookup(name)) === null,
        );
      }
      stage = "Fork";
      const result = await fly(
        "fork",
        r.source,
        "--checkpoint",
        cp,
        "--name",
        name,
      );
      requireMatch(
        result.source === r.source &&
          result.checkpoint === cp &&
          result.sprite_name === name,
      );
      const receipt = result.sprite;
      if (receipt.id === undefined) {
        // Some Fly fork events carry volume and lineage but no public ID.
        // list/info omit lineage. Compare the raw control-plane records too.
        const metadata = (target: string) =>
          run("api", "--org", org, "/v1/sprites/" + target);
        requireMatch(
          receipt.name === name &&
            receipt.organization === org &&
            typeof receipt.ref === "string" &&
            receipt.ref.trim() &&
            typeof receipt.rootfs_volume_id === "string" &&
            receipt.rootfs_volume_id.trim() &&
            receipt.fork_origin?.checkpoint_id === cp,
        );
        const base = await metadata(r.source);
        requireMatch(
          identity(base, org, r.source) === source &&
            typeof base.ref === "string" &&
            base.ref.trim() &&
            base.ref !== receipt.ref &&
            typeof base.rootfs_volume_id === "string" &&
            base.rootfs_volume_id.trim() &&
            base.rootfs_volume_id !== receipt.rootfs_volume_id &&
            receipt.fork_origin.source_compute_ref === base.ref,
        );
        const raw = await metadata(name);
        child = identity(raw, org, name);
        requireMatch(
          raw.ref === receipt.ref &&
            raw.rootfs_volume_id === receipt.rootfs_volume_id &&
            raw.fork_origin?.checkpoint_id === cp &&
            raw.fork_origin.source_compute_ref === base.ref &&
            identity(await fly("info", name), org, name) === child,
        );
      } else {
        child = identity(receipt, org, name);
      }
      requireMatch(child !== source);
    }
    stage = "Auto-idle verification";
    async function autoIdle() {
      const config = await fly("config", name);
      requireMatch(
        config.sprite === name &&
          typeof config.resources.auto_idle === "boolean",
      );
      requireMatch((await lookup(name)) === child);
      return config.resources.auto_idle;
    }
    requireMatch((await lookup(name)) === child);
    if (!(await autoIdle())) {
      stage = "Auto-idle update";
      await fly("config", "update", name, "--auto-idle");
      requireMatch(await autoIdle());
    }
    stage = "";
    return org + "/" + name + " created. Auto-idle verified." + from;
  } catch {
    return stage
      ? stage +
          " uncertain for " +
          org +
          "/" +
          name +
          "." +
          from +
          " Check Fly before any further action. No automatic retry."
      : "Could not verify organization, source or destination. Check Fly CLI access and names. No changes requested.";
  } finally {
    if (!stage) release();
  }
}
