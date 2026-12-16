import type { OrcaWorkerApi } from "orca/worker";
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { env as processEnv } from "node:process";
import { runtime } from "./runtime";
import type { Request, Snapshot } from "./protocol";

export const INVOKE_TIMEOUT_MS = 55000;

const SAFE_ENV_KEYS = [
  "MOONPOOL_PROFILE",
  "XDG_CONFIG_HOME",
  "FLY_CONFIG_DIR",
  "HTTPS_PROXY",
  "HTTP_PROXY",
  "NO_PROXY",
  "https_proxy",
  "http_proxy",
  "no_proxy",
  "SSL_CERT_FILE",
  "LANG",
  "LC_ALL",
] as const;

export function buildWorkerEnv(
  sourceEnv: Record<string, string | undefined> = processEnv,
  home: string = homedir(),
): Record<string, string> {
  const out: Record<string, string> = {
    HOME: home,
    PATH: "/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin",
  };
  for (const key of SAFE_ENV_KEYS) {
    const val = sourceEnv[key];
    if (val) out[key] = val;
  }
  return out;
}

export function sanitizeErrorCode(raw: unknown): string {
  return typeof raw === "string" && /^[a-z][a-z0-9_]{0,40}$/.test(raw)
    ? raw
    : "runtime_failed";
}

export type InvokeFn = (
  workspace: string,
  request: Request,
  onErrorCode?: (code: string) => void,
) => Promise<Snapshot>;

export function invoke(
  workspace: string,
  request: Request,
  onErrorCode?: (code: string) => void,
): Promise<Snapshot> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (code: string) => {
      if (settled) return;
      settled = true;
      onErrorCode?.(sanitizeErrorCode(code));
      reject(
        Error("Check private configuration, identity and pending operations"),
      );
    };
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
        env: buildWorkerEnv(),
        timeout: INVOKE_TIMEOUT_MS,
        maxBuffer: 4 * 1024 * 1024,
      },
      (err, out) => {
        if (err) {
          return fail(
            err.killed || err.code === "ETIMEDOUT"
              ? "exec_timeout"
              : "exec_failed",
          );
        }
        try {
          const value = JSON.parse(out);
          if (!value || typeof value !== "object") return fail("invalid_output");
          if (value.error) return fail(sanitizeErrorCode(value.error));
          if (!settled) {
            settled = true;
            resolve(value);
          }
        } catch {
          fail("invalid_output");
        }
      },
    );
    child.stdin?.on("error", () => fail("stdin_error"));
    child.stdin?.end(
      JSON.stringify(runtime) +
        "\n" +
        JSON.stringify({ ...request, workspace }) +
        "\n",
    );
  });
}

async function updateStatusBar(orca: OrcaWorkerApi, data: Snapshot) {
  const openCount = data.rows.filter((r) =>
    ["running", "unknown"].includes(r.state),
  ).length;
  const hasUnknown =
    data.state === "unknown" || data.rows.some((r) => r.state === "unknown");
  await orca.host.call("statusBar.update", {
    id: "state",
    text: "Last · " + data.state + " · " + openCount + " open",
    tooltip: data.title,
    tone: hasUnknown ? "warning" : "neutral",
  });
}

export function createActivate(runInvoke: InvokeFn = invoke) {
  return function activate(orca: OrcaWorkerApi) {
    const logError = (code: string) => {
      orca.log("sprites-two: " + sanitizeErrorCode(code));
    };
    const context = async () =>
      (await orca.host.call("workspace.readContext"))?.workspaceId;

    async function inspect(request: Request) {
      if (!request || typeof request.action !== "string")
        throw Error("Invalid request");
      const current = await orca.host.call("workspace.readContext");
      const ws = current?.workspaceId;
      if (!ws) throw Error("Select a linked workspace");
      if (request.action === "verify" || request.action === "onboard" || request.action === "fork") {
        const inventory = await orca.host.call("workspace.list");
        const matches = inventory.workspaces.filter(row => row.id === ws);
        if (inventory.truncated || matches.length !== 1 ||
            matches[0].hostId !== "local" || !matches[0].path.startsWith("/"))
          throw Error("Select one verified local workspace with a local path");
        request = { ...request, localPath: matches[0].path };
      }
      if (!["observe", "local", "onboard", "verify"].includes(request.action)) {
        if (!request.revision) throw Error("Confirm in panel");
        await runInvoke(ws, request, logError);
        request = { action: "local" };
      }
      const data = await runInvoke(ws, request, logError);
      const hints = [...data.hints];
      try {
        const { agents } = await orca.host.call("agents.list", {
          workspaceId: ws,
        });
        hints.push(agentHint(agents, current.terminals.length));
      } catch {
        hints.push("Agent activity unknown");
      }
      const snapshot: Snapshot = { ...data, hints };
      if ((await context()) !== ws) throw Error("Workspace changed");
      await updateStatusBar(orca, snapshot);
      return snapshot;
    }

    orca.panels.handle("inspect", inspect);

    for (const action of ["local", "observe"]) {
      orca.commands.register(action, async () => {
        const data = await inspect({ action });
        orca.panels.post("changed", { snapshot: data });
        return [
          data.title,
          data.state,
          ...data.hints,
          ...data.rows.map((r) => r.kind + " " + r.state),
        ].join("\n");
      });
    }

    orca.commands.register("identity", async () => {
      const ws = await context();
      if (!ws) {
        throw Error(
          "No workspace focused. Focus a workspace and run this command again.",
        );
      }
      return ws;
    });

    let focusSeq = 0;
    orca.events.on("workspace.changed", async (payload) => {
      const seq = ++focusSeq;
      orca.panels.post("changed", { clear: true });
      const ws =
        payload && "context" in payload
          ? payload.context?.workspaceId
          : await context();
      if (!ws) {
        if (seq !== focusSeq) return;
        await orca.host.call("statusBar.update", {
          id: "state",
          text: "Moonpool · unknown",
          tooltip: "Select a linked workspace",
          tone: "warning",
        });
        return;
      }
      try {
        const snapshot = await inspect({ action: "local" });
        if (seq !== focusSeq) return;
        orca.panels.post("changed", { snapshot });
      } catch {
        if (seq !== focusSeq) return;
        await orca.host.call("statusBar.update", {
          id: "state",
          text: "Moonpool · unknown",
          tooltip: "Refresh local jobs",
          tone: "warning",
        });
        orca.panels.post("changed", { clear: true, failed: true });
      }
    });
  };
}

const activate = createActivate();
export default activate;

export function agentHint(agents: { state: string }[], terminals: number) {
  return (
    agents.filter((a) => a.state !== "done").length +
    " possible agents including approvals · " +
    terminals +
    " terminals"
  );
}
