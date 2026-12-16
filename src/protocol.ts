export type RecordRow = {
  key: string;
  kind: string;
  state: string;
  at: number;
  ended?: number;
  claim?: string;
  checkpoint?: string;
  child?: string;
};
export type Snapshot = {
  existing?: boolean;
  title: string;
  state: string;
  at: number;
  revision: string;
  options: string[];
  hints: string[];
  rows: RecordRow[];
};
export type Request = { action: string; revision?: string; localPath?: string };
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
