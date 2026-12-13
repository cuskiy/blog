export const block = 1024;
export const channels = 2;
export const bytes = channels * block * Float32Array.BYTES_PER_ELEMENT;

export function queueSize(rate: number) {
  const depth = 8 * Math.ceil((rate * 0.4) / block);
  return { prime: Math.ceil((rate * 1.2) / block), depth };
}

// Credits include in-flight blocks. Never spend consecutive turns predicting
// while the worklet has room, or speculate below one quarter of the reserve.
export function shouldPredict(free: number, depth: number, predicted: boolean): boolean {
  return free === 0 || (!predicted && depth - free >= depth / 4);
}

export interface Meter {
  readonly underruns: number;
  readonly missingFrames: number;
  readonly minimumQueuedFrames: number | null;
  readonly playedFrames: number;
}

export interface Resources {
  readonly renderedFrames: number;
  readonly peakDecodedBytes: number;
  readonly peakPinnedBytes: number;
  readonly wasmBytes: number;
  readonly cacheHits: number;
  readonly cacheMisses: number;
  readonly discarded: number;
  readonly saturatedVelocities: number;
  readonly longestRenderMs: number;
  readonly longestPredictionMs: number;
}

export type Failure =
  "input" | "state" | "activation" | "bank" | "midi" | "capacity" | "timeout" | "output" | "disposed";

export interface Tag {
  readonly bank: number;
  readonly song: number;
  readonly seq: number;
}

export type Transport = Tag & { type: "play" | "pause" };

export type Request =
  | Transport
  | (Tag & { type: "seek"; frame: number })
  | (Tag & ({ type: "bank"; data: ArrayBuffer; rate: number } | { type: "song"; data: ArrayBuffer; depth: number }));

export type Reply = Tag &
  (
    | { type: "bank-ready" }
    | { type: "ready"; port: MessagePort; duration: number; frame: number }
    | { type: "resources"; resources: Resources }
    | { type: "error"; code: Failure; message: string }
  );

export type Packet = Tag & ({ type: "pcm"; data: ArrayBuffer; frames: number } | { type: "end" });

export type Notice = Tag & { type: "bound" | "playing" | "paused" | "ended" | "meter" | "buffering"; meter: Meter };

export type Control =
  | Transport
  | (Tag & { type: "connect"; port: MessagePort; frame: number; gain: number; seek: boolean })
  | { type: "volume"; gain: number }
  | { type: "stop" }
  | { type: "close" };

export interface Output {
  readonly module: WebAssembly.Module;
  readonly boost: number;
  readonly depth: number;
  readonly prime: number;
}

// Only our checked, statically linked numeric WASM commands cross this ABI.
// Validate every export before constructing a view or accepting a command.
export function assertModule<K extends string>(
  api: WebAssembly.Exports,
  names: readonly K[],
): asserts api is WebAssembly.Exports & { memory: WebAssembly.Memory } & Record<K, (...args: number[]) => number> {
  if (!(api.memory instanceof WebAssembly.Memory) || names.some((k) => typeof api[k] !== "function"))
    throw new Error("Incompatible MIDI module");
}
