import type { OrcaWorkerApi } from "orca/worker";
import { execFile } from "node:child_process";
import { mkdirSync, rmdirSync } from "node:fs";
import { homedir } from "node:os";
import { env } from "node:process";
import { provision, type Fly } from "./provision";

export default function activate(orca: OrcaWorkerApi) {
  orca.panels.handle("provision", (request) => {
    const root = homedir() + "/.moonpool-reservations";
    const deadline = Date.now() + 105000;
    const run: Fly = (...args) =>
      new Promise((resolve, reject) => {
        const timeout = deadline - Date.now();
        if (timeout <= 0) return reject();
        const child = execFile(
          "fly",
          ["sprites", ...args],
          {
            cwd: root,
            encoding: "utf8",
            timeout,
            maxBuffer: 2 ** 20,
            env: {
              HOME: homedir(),
              PATH:
                "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:" +
                homedir() +
                "/.fly/bin",
              FLY_NO_PROMPT: "1",
              FLY_NO_UPDATE_CHECK: "1",
              ...(env.FLY_CONFIG_DIR
                ? { FLY_CONFIG_DIR: env.FLY_CONFIG_DIR }
                : {}),
            },
          },
          (err, out) => {
            if (err) return reject();
            try {
              resolve(JSON.parse(out));
            } catch {
              reject();
            }
          },
        );
        child.stdin?.on("error", () => {});
        child.stdin?.end("");
      });
    return provision(request, run, () => {
      mkdirSync(root, { recursive: true, mode: 0o700 });
      const path = root + "/" + request.org + "." + request.name;
      mkdirSync(path, { mode: 0o700 });
      return () => rmdirSync(path);
    });
  });
}
