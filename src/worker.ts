import type { OrcaWorkerApi } from "orca/worker";
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { runtime } from "./runtime";
import type { Request, Snapshot } from "./protocol";

export function invoke(workspace: string, request: Request): Promise<Snapshot> {
  return new Promise((resolve, reject) => {
    const fail = () =>
      reject(
        Error("Check private configuration, identity and pending operations"),
      );
    const child = execFile(
      "/usr/bin/env",
      [
        "python3",
        "-IB",
        "-c",
        "import sys,json; exec(json.loads(sys.stdin.readline()))",
      ],
      {
        encoding: "utf8",
        env: {
          HOME: homedir(),
          PATH: "/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin",
        },
      },
      (err, out) => {
        if (err) return fail();
        try {
          const value = JSON.parse(out);
          if (value.error) return fail();
          resolve(value);
        } catch {
          fail();
        }
      },
    );
    child.stdin?.on("error", fail);
    child.stdin?.end(
      JSON.stringify(runtime) +
        "\n" +
        JSON.stringify({ ...request, workspace }) +
        "\n",
    );
  });
}

export default function activate(orca: OrcaWorkerApi) {
  const context = async () =>
    (await orca.host.call("workspace.readContext"))?.workspaceId;
  async function inspect(request: Request) {
    if (!request || typeof request.action !== "string")
      throw Error("Invalid request");
    const current = await orca.host.call("workspace.readContext");
    const ws = current?.workspaceId;
    if (!ws) throw Error("Select a linked workspace");
    if (!["observe", "local"].includes(request.action)) {
      if (!request.revision) throw Error("Confirm in panel");
      await invoke(ws, request);
      request = { action: "local" };
    }
    const data = await invoke(ws, request);
    try {
      const { agents } = await orca.host.call("agents.list", {
        workspaceId: ws,
      });
      data.hints.push(agentHint(agents, current.terminals.length));
    } catch {
      data.hints.push("Agent activity unknown");
    }
    if ((await context()) !== ws) throw Error("Workspace changed");
    const count = data.rows.filter((r) =>
      ["running", "unknown"].includes(r.state),
    ).length;
    await orca.host.call("statusBar.update", {
      id: "state",
      text: "Last · " + data.state + " · " + count + " open",
      tooltip: data.title,
    });
    return data;
  }
  orca.panels.handle("inspect", inspect);
  for (const action of ["local", "observe"])
    orca.commands.register(action, async () => {
      const data = await inspect({ action });
      orca.panels.post("changed", { refresh: true });
      return [
        data.title,
        data.state,
        ...data.hints,
        ...data.rows.map((r) => r.kind + " " + r.state),
      ].join("\n");
    });
  orca.commands.register("identity", context);
  orca.events.on("workspace.changed", async () => {
    await orca.host.call("statusBar.update", {
      id: "state",
      text: "Sprites · unknown",
      tooltip: "Refresh local jobs",
    });
    orca.panels.post("changed", { refresh: true });
  });
}

export function agentHint(agents: { state: string }[], terminals: number) {
  return (
    agents.filter((a) => a.state !== "done").length +
    " possible agents including approvals · " +
    terminals +
    " terminals"
  );
}
