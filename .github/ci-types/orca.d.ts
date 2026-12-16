// Minimal Orca SDK ambient declarations for offline CI typechecking when `orca plugin types` is unavailable.
declare module "orca" {
  export type OrcaElement = { readonly $$typeof: symbol };
  export type OrcaNode =
    | OrcaElement
    | string
    | number
    | boolean
    | null
    | undefined
    | readonly OrcaNode[];
  export type OrcaComponent<P> = (props: P) => OrcaNode;
  export type ReadonlyAtom<T> = { readonly __orcaAtom: T };
  export type Atom<T> = ReadonlyAtom<T> & { readonly __orcaWritable: true };
  export type Disposable = { dispose(): void };
  export type JsonValue =
    | string
    | number
    | boolean
    | null
    | JsonValue[]
    | { [key: string]: JsonValue };
  export type Gap = "none" | "xs" | "sm" | "md" | "lg";
  export type Align = "start" | "center" | "end" | "stretch";
  export type Tone = "neutral" | "accent" | "success" | "warning" | "danger";
  export type Size = "xs" | "sm" | "md";
  export type Variant = "solid" | "outline" | "ghost";
  export type Press = () => unknown;
  export type WithChildren = { children?: OrcaNode };
  export type Leaf = { children?: never };

  export function atom<T>(initial: T): Atom<T>;
  export function atom<T>(key: string, initial: T): Atom<T>;
  export function read<T>(a: ReadonlyAtom<T>): T;
  export function set<T>(a: Atom<T>, value: T): void;

  export type PanelContext = {
    subscriptions: Disposable[];
    signal: AbortSignal;
    visible: ReadonlyAtom<boolean>;
    panel: { id: string };
  };

  export interface PluginRequests {}
  export interface PluginPanelEvents {}
  export type PluginRequestInput<K extends keyof PluginRequests> =
    PluginRequests[K] extends { input: infer I } ? I : undefined;
  export type PluginRequestOutput<K extends keyof PluginRequests> =
    PluginRequests[K] extends { output: infer O } ? O : null;
  export type PluginRequestOptions = { signal?: AbortSignal; timeoutMs?: number };

  export const plugin: {
    request<K extends keyof PluginRequests>(
      name: K,
      input?: PluginRequestInput<K>,
      options?: PluginRequestOptions,
    ): Promise<PluginRequestOutput<K>>;
    on<K extends keyof PluginPanelEvents>(
      event: K,
      handler: (payload: PluginPanelEvents[K]) => void,
    ): Disposable;
  };

  export const Stack: OrcaComponent<WithChildren & { gap?: Gap; align?: Align }>;
  export const Row: OrcaComponent<
    WithChildren & {
      gap?: Gap;
      align?: Align;
      justify?: "start" | "center" | "end" | "between";
      wrap?: boolean;
    }
  >;
  export const Text: OrcaComponent<
    WithChildren & {
      tone?: Tone;
      muted?: boolean;
      size?: Size;
      weight?: "regular" | "medium" | "semibold";
      truncate?: boolean;
    }
  >;
  export const Heading: OrcaComponent<WithChildren & { level?: 1 | 2 | 3 }>;
  export const Button: OrcaComponent<
    WithChildren & {
      variant?: Variant;
      tone?: Tone;
      size?: Size;
      disabled?: boolean;
      onPress?: Press;
    }
  >;
  export const Badge: OrcaComponent<WithChildren & { tone?: Tone }>;
  export const Card: OrcaComponent<
    WithChildren & { title?: string; description?: string }
  >;
  export const Code: OrcaComponent<WithChildren & { block?: boolean }>;
  export const Spinner: OrcaComponent<
    Leaf & { label: string; labelHidden?: boolean }
  >;
  export const RelativeTime: OrcaComponent<
    Leaf & { at: number; format?: "long" | "short" | "duration"; tone?: Tone; muted?: boolean }
  >;
  export const Fragment: unique symbol;
}

declare module "orca/jsx-runtime" {
  import type { OrcaElement, OrcaNode } from "orca";
  export { Fragment } from "orca";
  export function jsx(type: unknown, props: object, key?: string | number): OrcaElement;
  export function jsxs(type: unknown, props: object, key?: string | number): OrcaElement;
  export namespace JSX {
    type Element = OrcaElement;
    type ElementType = (props: never) => OrcaNode;
    type ElementChildrenAttribute = { children: unknown };
    type IntrinsicAttributes = { key?: string | number };
    type IntrinsicElements = {};
  }
}

declare module "orca/worker" {
  import type {
    Disposable,
    PluginPanelEvents,
    PluginRequestInput,
    PluginRequestOutput,
    PluginRequests,
    Tone,
  } from "orca";

  export type WorkspaceContext = {
    workspaceId?: string;
    branch: string;
    displayName: string;
    terminals: { id: string; title?: string }[];
  };

  export type WorkerHostMethods = {
    "workspace.list": { params: undefined; result: { workspaces: { id: string; hostId: string | null; path: string }[]; truncated: boolean } };
    "workspace.readContext": { params: undefined; result: WorkspaceContext | null };
    "agents.list": {
      params: { workspaceId?: string } | undefined;
      result: { agents: { state: "working" | "blocked" | "waiting" | "done" }[] };
    };
    "statusBar.update": {
      params: {
        id: string;
        text?: string;
        icon?: string;
        tone?: Tone;
        tooltip?: string;
        visible?: boolean;
      };
      result: { ok: true };
    };
  };

  export type WorkerPluginEvents = {
    "workspace.changed": { context: WorkspaceContext | null };
  };

  export type OrcaWorkerApi = {
    readonly commands: {
      register(commandId: string, handler: (args: unknown) => unknown): Disposable;
    };
    readonly events: {
      on<E extends keyof WorkerPluginEvents>(
        event: E,
        handler: (payload: WorkerPluginEvents[E]) => void | Promise<void>,
      ): Disposable;
    };
    readonly host: {
      call<M extends keyof WorkerHostMethods>(
        method: M,
        ...args: undefined extends WorkerHostMethods[M]["params"]
          ? [params?: WorkerHostMethods[M]["params"]]
          : [params: WorkerHostMethods[M]["params"]]
      ): Promise<WorkerHostMethods[M]["result"]>;
    };
    readonly panels: {
      handle<K extends keyof PluginRequests>(
        name: K,
        handler: (
          input: PluginRequestInput<K>,
        ) => PluginRequestOutput<K> | Promise<PluginRequestOutput<K>>,
      ): Disposable;
      post<K extends keyof PluginPanelEvents>(
        event: K,
        payload: PluginPanelEvents[K],
      ): void;
    };
    log(message: string): void;
  };
}

declare module "orca/testing" {
  import type {
    OrcaNode,
    PanelContext,
    PluginPanelEvents,
    PluginRequestInput,
    PluginRequestOutput,
    PluginRequests,
  } from "orca";
  import type { OrcaWorkerApi, WorkerPluginEvents } from "orca/worker";

  export type TestElement = {
    type: string;
    key: string | undefined;
    role: string;
    label: string | undefined;
    text: string;
    props: Readonly<Record<string, unknown>>;
    disabled: boolean;
    path: string;
  };
  export type TestQuery = {
    type?: string;
    role?: string;
    text?: string | RegExp;
    label?: string | RegExp;
    testId?: string;
  };
  export type MockHost = {
    callsOf(method: string): unknown[];
  };
  export type MockRequests = {
    [K in keyof PluginRequests]?:
      | PluginRequestOutput<K>
      | ((
          input: PluginRequestInput<K>,
        ) => PluginRequestOutput<K> | Promise<PluginRequestOutput<K>>);
  };
  export type MockHostOptions = {
    results?: Record<string, unknown>;
    requests?: MockRequests;
  };
  export function mockHost(options?: MockHostOptions): MockHost;
  export type PanelModule = {
    default?: () => OrcaNode;
    setup?: (ctx: PanelContext) => void | (() => void);
  };
  export type TestPanel = {
    readonly errors: readonly unknown[];
    readonly warnings: readonly string[];
    find(query: TestQuery): TestElement | null;
    press(target: TestElement | TestQuery): Promise<void>;
    post<K extends keyof PluginPanelEvents>(
      event: K,
      payload: PluginPanelEvents[K],
    ): Promise<void>;
    settled(): Promise<void>;
    unmount(): Promise<void>;
  };
  export function mount(
    target: PanelModule | (() => OrcaNode),
    options?: { host?: MockHost },
  ): Promise<TestPanel>;
  export type WorkerModule = {
    default?: (orca: OrcaWorkerApi) => unknown;
    [name: string]: unknown;
  };
  export type TestWorker = {
    readonly logs: readonly string[];
    readonly posts: readonly { event: string; payload?: unknown }[];
    emit<E extends keyof WorkerPluginEvents>(
      event: E,
      payload: WorkerPluginEvents[E],
    ): Promise<void>;
    command(commandId: string, args?: unknown): Promise<unknown>;
    request<K extends keyof PluginRequests>(
      name: K,
      input?: PluginRequestInput<K>,
    ): Promise<PluginRequestOutput<K>>;
    deactivate(): Promise<void>;
  };
  export function mountWorker(
    module: WorkerModule,
    options?: { host?: MockHost },
  ): Promise<TestWorker>;
  export function defineCheck<S extends Record<string, MockHostOptions>>(
    scenarios: S,
  ): S;
  export function test(name: string, fn: () => unknown): Promise<void>;
  export const assert: {
    ok(value: unknown, message?: string): asserts value;
    equal<T>(actual: unknown, expected: T, message?: string): asserts actual is T;
    deepEqual<T>(actual: unknown, expected: T, message?: string): asserts actual is T;
    rejects(
      promise: Promise<unknown> | (() => Promise<unknown>),
      expected?: RegExp | Error,
    ): Promise<void>;
  };
}
