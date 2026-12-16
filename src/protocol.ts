export type RecordRow = {
  key: string;
  kind: string;
  state: string;
  at: number;
  ended?: number;
  checkpoint?: string;
  child?: string;
};
export type Snapshot = {
  title: string;
  state: string;
  at: number;
  revision: string;
  options: string[];
  hints: string[];
  rows: RecordRow[];
};
export type Request = { action: string; revision?: string };
export type ChangedEvent = {
  refresh?: boolean;
  clear?: boolean;
  failed?: boolean;
  snapshot?: Snapshot;
};
declare module "orca" {
  interface PluginRequests {
    inspect: { input: Request; output: Snapshot };
  }
  interface PluginPanelEvents {
    changed: ChangedEvent;
  }
}
