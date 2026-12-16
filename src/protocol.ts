export type Snapshot = {
  title: string;
  state: string;
  at: number;
  revision: string;
  options: string[];
  hints: string[];
  rows: { key: string; kind: string; state: string; at: number }[];
};
export type Request = { action: string; revision?: string };
declare module "orca" {
  interface PluginRequests {
    inspect: { input: Request; output: Snapshot };
  }
  interface PluginPanelEvents {
    changed: { refresh: boolean };
  }
}
