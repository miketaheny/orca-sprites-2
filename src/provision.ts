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
      child = identity(result.sprite, org, name);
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
