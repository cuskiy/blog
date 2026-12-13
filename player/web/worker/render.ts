import { assertModule, block, bytes, shouldPredict } from "../protocol.ts";
import type { Packet, Reply, Request, Tag, Failure } from "../protocol.ts";

declare const self: DedicatedWorkerGlobalScope;
declare const __DECODED_MIB__: number;

async function instantiate() {
  const { instance } = await WebAssembly.instantiateStreaming(fetch(new URL("./midi_render.wasm", import.meta.url)));
  const api = instance.exports;
  assertModule(api, [
    "input",
    "bank",
    "song",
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
  self.postMessage(message, message.type === "ready" ? [message.port] : []);
}
function failed(tag: Tag, error: unknown): void {
  reply({
    ...tag,
    type: "error",
    code: error instanceof RenderError ? error.code : "output",
    message: error instanceof Error ? error.message : "Rendering failed",
  });
}

// The render cursor only advances. Retain two queue lengths of raw stereo
// (including in-flight frames); never hold a voice or decoder snapshot.
function timeline(api: Engine, request: Extract<Request, { type: "song" }>) {
  const { data, depth } = request;
  const capacity = depth * 2;
  const history = new Uint8Array(capacity * bytes);
  function prepare() {
    copy(api, data, "midi");
    const offset = check(api, api.song(), "midi");
    return new Uint8Array(api.memory.buffer, offset, bytes);
  }
  let source = prepare();
  let rendered = 0;
  let eof = false;

  return {
    depth,
    duration: api.duration(),
    get rendered() {
      return rendered;
    },
    get eof() {
      return eof;
    },
    rewind(frame: number) {
      if (Math.floor(frame / block) < Math.ceil(rendered / block) - capacity) {
        source = prepare();
        rendered = 0;
        eof = false;
      }
    },
    render() {
      const frames = check(api, api.render(), "output");
      if (frames) history.set(source, ((rendered / block) % capacity) * bytes);
      rendered += frames;
      eof = frames < block;
    },
    read(cursor: number, target: ArrayBuffer) {
      const at = ((cursor / block) % capacity) * bytes;
      new Uint8Array(target).set(history.subarray(at, at + bytes));
      return Math.min(block, rendered - cursor);
    },
  };
}

function transport(api: Engine, rate: number, track: ReturnType<typeof timeline>, request: Tag, frame?: number) {
  const { bank, song } = request;
  const { depth } = track;
  let seq = request.seq;
  const tag = (): Tag => ({ bank, song, seq });
  const { port1: port, port2 } = new MessageChannel();
  const pool = Array.from({ length: depth }, () => new ArrayBuffer(bytes));
  const target = frame ?? 0;
  let cursor = target - (target % block);
  let seeking = frame !== undefined;
  if (seeking) track.rewind(target);
  let running = false;
  let ended = false;
  let longestRenderMs = 0;
  let longestPredictionMs = 0;
  let lastReport = 0;
  let scheduled = false;
  let predicted = false;
  // Yield between slices without nested timer clamping in background tabs.
  const jobs = new MessageChannel();
  function send(packet: Packet): void {
    port.postMessage(packet, packet.type === "pcm" ? [packet.data] : []);
  }
  function report(): void {
    lastReport = performance.now();
    reply({
      ...tag(),
      type: "resources",
      resources: {
        renderedFrames: track.rendered,
        peakDecodedBytes: api.stat(0),
        peakPinnedBytes: api.stat(1),
        cacheHits: api.stat(2),
        cacheMisses: api.stat(3),
        discarded: api.stat(4),
        saturatedVelocities: api.stat(5),
        wasmBytes: api.memory.buffer.byteLength,
        longestRenderMs,
        longestPredictionMs,
      },
    });
  }
  function ready(): void {
    report();
    reply({ ...tag(), type: "ready", port: port2, duration: track.duration, frame: target });
  }
  function render(): void {
    const before = performance.now();
    track.render();
    longestRenderMs = Math.max(longestRenderMs, performance.now() - before);
  }
  function schedule(): void {
    if (!scheduled && (running || seeking) && !ended) {
      scheduled = true;
      jobs.port2.postMessage(null);
    }
  }
  function pump(): void {
    scheduled = false;
    if ((!running && !seeking) || ended) return;
    try {
      if (performance.now() - lastReport >= 200) report();
      if (seeking) {
        // Yield after each block, even when restoring a long pedal or FX tail.
        if (track.rendered <= target && !track.eof) render();
        if (track.rendered <= target) {
          if (track.eof) throw new Error("Seek beyond rendered audio");
          schedule();
        } else {
          seeking = false;
          ready();
        }
        return;
      }
      if (!track.eof && cursor === track.rendered && shouldPredict(pool.length, depth, predicted)) {
        const beforePrediction = performance.now();
        const more = check(api, api.predict(rate * 2), "bank");
        longestPredictionMs = Math.max(longestPredictionMs, performance.now() - beforePrediction);
        predicted = true;
        if (more) schedule();
        if (more || pool.length === 0) return;
      }
      // A backward seek can fill the queue entirely from history.
      if (pool.length === 0) return;
      // A warm lookahead can be empty. Refill now instead of posting a
      // second job just to render the block we already have credit for.
      predicted = false;
      const data = pool.pop();
      if (!data) throw new Error("Missing stereo credit");
      if (cursor === track.rendered && !track.eof) render();
      if (cursor < track.rendered) {
        const frames = track.read(cursor, data);
        cursor += frames;
        send({ ...tag(), type: "pcm", frames, data });
      }
      if (cursor === track.rendered && track.eof) {
        ended = true;
        report();
        send({ ...tag(), type: "end" });
      } else {
        schedule();
      }
    } catch (error) {
      running = false;
      failed(tag(), error);
    }
  }
  jobs.port1.onmessage = pump;
  port.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => {
    if (data.byteLength !== bytes || pool.length >= depth) throw new Error("Invalid audio credit");
    pool.push(data);
    // The credit is already a fresh task. Refill directly unless a bounded
    // prediction or render turn is queued; never post a job just to wake up.
    if (!scheduled) pump();
  };
  port.onmessageerror = () => {
    failed(tag(), new Error("Lost audio credit"));
  };
  if (seeking) schedule();
  else ready();
  return {
    command(type: "play" | "pause", id: number) {
      seq = id;
      running = type === "play";
      if (running) schedule();
      else report();
    },
    close() {
      running = false;
      if (seeking) port2.close();
      seeking = false;
      jobs.port1.close();
      jobs.port2.close();
      port.close();
    },
  };
}

let current: ReturnType<typeof transport> | undefined;
let track: ReturnType<typeof timeline> | undefined;
let engine: Engine | undefined;
let rate = 0;
async function command(message: Request): Promise<void> {
  const { bank, song, seq } = message;
  const tag = { bank, song, seq };
  try {
    if (message.type === "bank") {
      engine = await instantiate();
      rate = message.rate;
      copy(engine, message.data, "bank");
      check(engine, engine.bank(rate, __DECODED_MIB__), "bank");
      reply({ ...tag, type: "bank-ready" });
    } else if (message.type === "song" || message.type === "seek") {
      if (engine === undefined) throw new Error("Missing bank");
      current?.close();
      current = undefined;
      if (message.type === "song") track = timeline(engine, message);
      if (!track) throw new Error("Missing timeline");
      current = transport(engine, rate, track, tag, message.type === "seek" ? message.frame : undefined);
    } else {
      if (current === undefined) throw new Error("Missing song");
      current.command(message.type, seq);
    }
  } catch (error) {
    failed(tag, error);
  }
}
self.onmessage = ({ data }: MessageEvent<Request>) => {
  void command(data);
};
