declare module "node:child_process" {
  export function execFile(
    path: string,
    args: string[],
    options: {
      encoding: "utf8";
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
