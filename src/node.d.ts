declare module "node:child_process" {
  export function execFile(
    path: string,
    args: string[],
    options: {
      encoding: "utf8";
      cwd: string;
      env: Record<string, string>;
      timeout?: number;
      maxBuffer?: number;
    },
    done: (
      err: { killed?: boolean; code?: string | number } | null,
      stdout: string,
    ) => void,
  ): {
    stdin: {
      end(data: string): void;
      on(event: string, cb: () => void): void;
    } | null;
  };
}
declare module "node:os" {
  export function homedir(): string;
}
declare module "node:process" {
  export const env: Record<string, string | undefined>;
}
declare module "node:fs" {
  export function mkdirSync(
    path: string,
    options: { recursive?: boolean; mode: number },
  ): unknown;
  export function rmdirSync(path: string): void;
}
