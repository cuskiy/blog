export const block = 1024;
export const channels = 2;
// 1 MiB of planar stereo per transfer. The final buffer may be shorter.
export const chunk = block * 128;
export const maxFrames = (256 << 20) / (channels * Float32Array.BYTES_PER_ELEMENT);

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
  | "input"
  | "state"
  | "activation"
  | "bank"
  | "midi"
  | "capacity"
  | "length"
  | "timeout"
  | "output"
  | "disposed";

export type Request =
  | { type: "bank"; id: number; data: ArrayBuffer; rate: number }
  | { type: "song"; id: number; data: ArrayBuffer; boost: number }
  | { type: "next" | "cancel"; id: number };

export type Reply =
  | { type: "bank-ready"; id: number }
  | { type: "score"; id: number; duration: number }
  | { type: "progress"; id: number; resources: Resources }
  | {
      type: "pcm";
      id: number;
      resources: Resources;
      data: Float32Array<ArrayBuffer>;
      frames: number;
      done: boolean;
    }
  | { type: "error"; id: number; code: Failure; message: string };

// Only our checked, statically linked numeric WASM commands cross this ABI.
// Validate every export before constructing a view or accepting a command.
export function assertModule<K extends string>(
  api: WebAssembly.Exports,
  names: readonly K[],
): asserts api is WebAssembly.Exports & { memory: WebAssembly.Memory } & Record<K, (...args: number[]) => number> {
  if (!(api.memory instanceof WebAssembly.Memory) || names.some((k) => typeof api[k] !== "function"))
    throw new Error("Incompatible MIDI module");
}
