declare module "node:child_process" {
  export function execFile(
    path: string,
    args: string[],
    options: { encoding: "utf8"; env: Record<string, string> },
    done: (err: unknown, stdout: string) => void,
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
