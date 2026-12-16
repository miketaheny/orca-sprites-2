import type { Snapshot } from "./protocol";

export const sample: Snapshot = {
  state: "warm",
  at: 1,
  title: "example/project",
  hints: ["Fly · last 24h · 43.00 CPU s · cost unknown"],
  rows: [
    {
      key: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      kind: "check",
      state: "unknown",
      at: 1,
    },
    {
      key: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      kind: "checkpoint",
      state: "success",
      at: 2,
      ended: 3,
      checkpoint: "v2",
    },
    {
      key: "cccccccccccccccccccccccccccccccc",
      kind: "fork",
      state: "success",
      at: 1,
      ended: 2,
      child: "sprite-child",
    },
    {
      key: "dddddddddddddddddddddddddddddddd",
      kind: "build",
      state: "failed",
      at: 1,
      ended: 2,
    },
  ],
  options: ["review", "recover-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"],
  revision: "first",
};
