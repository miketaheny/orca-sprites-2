declare module "node:child_process" {
  export function spawn(
    command: string,
    args: string[],
    options: {
      cwd: string;
      env: Record<string, string>;
      detached: true;
      stdio: ["ignore", "pipe", "ignore"];
    },
  ): {
    pid?: number;
    stdout: {
      setEncoding(encoding: "utf8"): void;
      on(event: "data", fn: (s: string) => void): void;
    };
    once(
      event: "error" | "exit" | "close",
      fn: (status: number | null) => void,
    ): void;
  };
}
declare module "node:os" {
  export function homedir(): string;
}
declare module "node:process" {
  export function kill(pid: number, signal: "SIGKILL"): void;
  export const env: Record<string, string | undefined>;
}
declare module "node:fs" {
  export function mkdtempSync(prefix: string): string;
  export function writeFileSync(path: string, data: string): void;
  export function rmSync(
    path: string,
    options: { recursive: true; force: true },
  ): void;
  export function mkdirSync(
    path: string,
    options: { recursive?: boolean; mode: number },
  ): unknown;
  export function rmdirSync(path: string): void;
}
