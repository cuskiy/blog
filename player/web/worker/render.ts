import { assertModule, block, channels, chunk, maxFrames } from "../protocol.ts";
import type { Failure, Reply, Request, Resources } from "../protocol.ts";

declare const self: DedicatedWorkerGlobalScope;
declare const __DECODED_MIB__: number;

async function instantiate() {
  const { instance } = await WebAssembly.instantiateStreaming(fetch(new URL("./midi_render.wasm", import.meta.url)));
  const api = instance.exports;
  assertModule(api, [
    "input",
    "bank",
    "song",
    "clear_song",
    "duration",
    "render",
    "predict",
    "stat",
    "error_ptr",
    "error_size",
    "block_size",
  ]);
  if (api.block_size() !== block) throw new Error("Mismatched audio block size");
  return api;
}
type Engine = Awaited<ReturnType<typeof instantiate>>;

class RenderError extends Error {
  readonly code: Failure;
  constructor(code: Failure, message: string) {
    super(message);
    this.code = code;
  }
}

function check(api: Engine, n: number, code: Failure): number {
  if (n >= 0) return n;
  const message = new TextDecoder().decode(new Uint8Array(api.memory.buffer, api.error_ptr(), api.error_size()));
  throw new RenderError(/budget|capacity|reservation|memory|scratch/u.test(message) ? "capacity" : code, message);
}

function copy(api: Engine, data: ArrayBuffer, code: Failure): void {
  const offset = check(api, api.input(data.byteLength), code);
  new Uint8Array(api.memory.buffer, offset, data.byteLength).set(new Uint8Array(data));
}

function reply(message: Reply): void {
  self.postMessage(message, message.type === "pcm" ? [message.data.buffer] : []);
}

function capacity(api: Engine, frames: number): void {
  if (frames <= maxFrames) return;
  check(api, api.clear_song(), "output");
  throw new RenderError("length", "Rendered audio exceeds 256 MiB including releases");
}

function prepare(api: Engine, rate: number, request: Extract<Request, { type: "song" }>) {
  const { id, data, boost } = request;
  copy(api, data, "midi");
  const offset = check(api, api.song(boost), "midi");
  const duration = api.duration();
  capacity(api, duration);
  const pcm = new Float32Array(api.memory.buffer, offset, block * channels);
  let output: Float32Array<ArrayBuffer> | undefined;
  let filled = 0;
  let renderedFrames = 0;
  let longestRenderMs = 0;
  let longestPredictionMs = 0;
  reply({ type: "score", id, duration });

  function resources(): Resources {
    return {
      renderedFrames,
      peakDecodedBytes: api.stat(0),
      peakPinnedBytes: api.stat(1),
      cacheHits: api.stat(2),
      cacheMisses: api.stat(3),
      discarded: api.stat(4),
      saturatedVelocities: api.stat(5),
      wasmBytes: api.memory.buffer.byteLength,
      longestRenderMs,
      longestPredictionMs,
    };
  }

  // One request grants one transfer. Slow passages yield for cancellation
  // and progress without turning every synthesis block into a source node.
  function next(cancel: boolean): boolean {
    if (cancel) {
      check(api, api.clear_song(), "output");
      return true;
    }
    output ??= new Float32Array(chunk * channels);
    const deadline = performance.now() + 100;
    do {
      const start = performance.now();
      check(api, api.predict(rate * 2), "bank");
      const before = performance.now();
      longestPredictionMs = Math.max(longestPredictionMs, before - start);
      const n = check(api, api.render(), "output");
      longestRenderMs = Math.max(longestRenderMs, performance.now() - before);
      if (n > block) throw new Error("Invalid render block");
      capacity(api, renderedFrames + n);
      output.set(pcm.subarray(0, n), filled);
      output.set(pcm.subarray(block, block + n), chunk + filled);
      filled += n;
      renderedFrames += n;
      const done = n < block;
      if (done || filled === chunk) {
        const stats = resources();
        if (done) check(api, api.clear_song(), "output");
        reply({ type: "pcm", id, resources: stats, data: output, frames: filled, done });
        output = undefined;
        filled = 0;
        return done;
      }
    } while (performance.now() < deadline);
    reply({ type: "progress", id, resources: resources() });
    return false;
  }
  return { id, next };
}

let current: ReturnType<typeof prepare> | undefined;
let engine: Engine | undefined;
let rate = 0;

async function command(message: Request): Promise<void> {
  const { id } = message;
  try {
    if (message.type === "bank") {
      engine = await instantiate();
      rate = message.rate;
      copy(engine, message.data, "bank");
      check(engine, engine.bank(rate, __DECODED_MIB__), "bank");
      reply({ type: "bank-ready", id });
    } else if (message.type === "song") {
      if (!engine) throw new Error("Missing bank");
      current = prepare(engine, rate, message);
    } else if (current?.id === id && current.next(message.type === "cancel")) {
      current = undefined;
    }
  } catch (error) {
    current = undefined;
    reply({
      type: "error",
      id,
      code: error instanceof RenderError ? error.code : "output",
      message: error instanceof Error ? error.message : "Rendering failed",
    });
  }
}
self.onmessage = ({ data }: MessageEvent<Request>) => {
  void command(data);
};
