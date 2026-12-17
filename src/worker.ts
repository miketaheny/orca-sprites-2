import type { OrcaWorkerApi } from "orca/worker";
import { spawn } from "node:child_process";
import {
  mkdirSync,
  rmdirSync,
  mkdtempSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { homedir } from "node:os";
import { env, kill } from "node:process";
import { provision, type Fly } from "./provision";

const active = new Map<AbortController, Promise<string>>();
export async function deactivate() {
  const pending = [...active.values()];
  for (const controller of active.keys()) controller.abort();
  await Promise.allSettled(pending);
}

export default function activate(orca: OrcaWorkerApi) {
  orca.panels.handle("provision", (request, { signal }) => {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    if (signal.aborted) cancel();
    else signal.addEventListener("abort", cancel, { once: true });
    const root = homedir() + "/.moonpool-reservations";
    const deadline = Date.now() + 105000;
    const run: Fly = async (...args) => {
      const timeout = deadline - Date.now();
      if (timeout <= 0 || controller.signal.aborted) throw Error("Cancelled");
      // fly sprites api invokes curl and uses transient header files.
      const temp = args[0] === "api" ? mkdtempSync(root + "/read-") : undefined;
      try {
        if (temp) writeFileSync(temp + "/.curlrc", "");
        return await new Promise<Record<string, unknown>>((resolve, reject) => {
          const child = spawn("fly", ["sprites", ...args], {
            cwd: root,
            detached: true,
            stdio: ["ignore", "pipe", "ignore"],
            env: {
              HOME: homedir(),
              PATH:
                "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:" +
                homedir() +
                "/.fly/bin",
              FLY_NO_PROMPT: "1",
              FLY_NO_UPDATE_CHECK: "1",
              ...(temp ? { TMPDIR: temp, CURL_HOME: temp } : {}),
              ...(env.FLY_CONFIG_DIR
                ? { FLY_CONFIG_DIR: env.FLY_CONFIG_DIR }
                : {}),
            },
          });
          let failed = false,
            output = "",
            exited = false;
          const stop = () => {
            failed = true;
            // Only the dedicated POSIX process group of this live invocation.
            if (child.pid && !exited) {
              try {
                kill(-child.pid, "SIGKILL");
              } catch {
                /* already exited */
              }
            }
          };
          const timer = setTimeout(stop, timeout);
          controller.signal.addEventListener("abort", stop, { once: true });
          child.stdout.setEncoding("utf8");
          child.stdout.on("data", (chunk) => {
            if (output.length + chunk.length > 2 ** 20) stop();
            else output += chunk;
          });
          child.once("error", () => {
            failed = true;
          });
          child.once("exit", () => {
            exited = true;
          });
          child.once("close", (code) => {
            clearTimeout(timer);
            controller.signal.removeEventListener("abort", stop);
            if (failed || code !== 0) return reject();
            try {
              resolve(JSON.parse(output));
            } catch {
              reject();
            }
          });
        });
      } finally {
        if (temp) rmSync(temp, { recursive: true, force: true });
      }
    };
    const task = provision(request, run, () => {
      mkdirSync(root, { recursive: true, mode: 0o700 });
      const path = root + "/" + request.org + "." + request.name;
      mkdirSync(path, { mode: 0o700 });
      return () => rmdirSync(path);
    });
    active.set(controller, task);
    return task.finally(() => {
      signal.removeEventListener("abort", cancel);
      active.delete(controller);
    });
  });
}
