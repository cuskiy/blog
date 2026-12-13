import { assertModule, block, bytes } from "./protocol.ts";
import type { Control, Output, Packet, Notice, Tag } from "./protocol.ts";

declare abstract class AudioWorkletProcessor {
  readonly port: MessagePort;
  abstract process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean;
}
declare function registerProcessor(
  name: string,
  ctor: new (options: { processorOptions: Output }) => AudioWorkletProcessor,
): void;
declare const sampleRate: number;

function instantiate(module: WebAssembly.Module, depth: number) {
  const api = new WebAssembly.Instance(module).exports;
  assertModule(api, [
    "init",
    "reserve",
    "push",
    "pull",
    "skip",
    "wait",
    "queued",
    "volume",
    "minimum",
    "gaps",
    "missing",
  ]);
  api.init(depth, sampleRate, 1);
  if (!api.reserve()) throw new Error("Missing output storage");
  return api;
}
type Api = ReturnType<typeof instantiate>;

class Stereo extends AudioWorkletProcessor {
  readonly #options: Output;
  readonly #api: Api;
  readonly #memory: Uint8Array;
  #left: Float32Array;
  #right: Float32Array;
  readonly #credits: (ArrayBuffer | undefined)[];
  #port: MessagePort | undefined;
  #session: Tag | undefined;
  #seq = 0;
  #write = 0;
  #read = 0;
  #partial = 0;
  #played = 0;
  #unreported = 0;
  #previousGaps = 0;
  #previousMissing = 0;
  #skip = 0;
  #mode: "idle" | "prime" | "playing" | "buffering" = "idle";
  #eof = false;
  #closed = false;
  constructor({ processorOptions: o }: { processorOptions: Output }) {
    super();
    this.#options = o;
    this.#credits = Array.from({ length: o.depth });
    const x = (this.#api = instantiate(o.module, o.depth));
    const address = x.pull(0, 1);
    this.#memory = new Uint8Array(x.memory.buffer);
    // Seed the current Web Audio default, not a fixed quantum requirement.
    this.#left = new Float32Array(x.memory.buffer, address, 128);
    this.#right = new Float32Array(x.memory.buffer, address + block * 4, 128);
    this.port.onmessage = ({ data }: MessageEvent<Control>) => {
      if (data.type === "connect") {
        this.#stop();
        const { bank, song, seq, port } = data;
        this.#session = { bank, song, seq };
        this.#seq = seq;
        this.#port = port;
        this.#played = data.frame;
        this.#skip = data.frame % block;
        // The final callbacks before a seek may not have reached the host.
        this.#previousGaps = data.seek ? this.#previousGaps + x.gaps() : 0;
        this.#previousMissing = data.seek ? this.#previousMissing + x.missing() : 0;
        x.init(o.depth, sampleRate, o.boost);
        x.volume(data.gain, 0);
        port.onmessage = ({ data }: MessageEvent<Packet>) => {
          this.#receive(data);
        };
        port.onmessageerror = () => {
          throw new Error("Lost stereo audio");
        };
        this.#notice("bound");
      } else if (data.type === "volume") {
        x.volume(data.gain, Math.round(sampleRate * 0.005));
      } else if (data.type === "stop" || data.type === "close") {
        this.#stop();
        if (data.type === "close") {
          this.#closed = true;
          this.port.close();
        }
      } else if (
        this.#session &&
        data.bank === this.#session.bank &&
        data.song === this.#session.song &&
        data.seq >= this.#seq
      ) {
        this.#seq = data.seq;
        if (data.type === "pause") {
          this.#mode = "idle";
          this.#notice("paused");
        } else {
          this.#mode = "prime";
          this.#tryStart();
        }
      }
    };
  }

  #stop(): void {
    if (this.#port) {
      this.#port.onmessage = null;
      this.#port.onmessageerror = null;
      this.#port.close();
      this.#port = undefined;
    }
    this.#session = undefined;
    this.#credits.fill(undefined);
    this.#write = this.#read = this.#partial = this.#played = this.#unreported = 0;
    this.#mode = "idle";
    this.#eof = false;
  }

  #notice(type: Notice["type"]): void {
    if (!this.#session) throw new Error("Missing audio session");
    const { bank, song } = this.#session;
    const x = this.#api;
    const minimum = x.minimum();
    const message: Notice = {
      bank,
      song,
      seq: this.#seq,
      type,
      meter: {
        underruns: this.#previousGaps + x.gaps(),
        missingFrames: this.#previousMissing + x.missing(),
        minimumQueuedFrames: minimum < 0 ? null : minimum,
        playedFrames: this.#played,
      },
    };
    this.port.postMessage(message);
    this.#unreported = 0;
  }

  #receive(packet: Packet): void {
    const o = this.#session;
    if (packet.song !== o?.song || packet.bank !== o.bank || packet.seq < o.seq) return;
    const x = this.#api;
    // This FIFO carries the entire song. Bytes sent before a pause are
    // still needed after it, regardless of the latest control sequence.
    if (packet.type === "pcm") {
      const at = x.reserve();
      if (
        !at ||
        packet.data.byteLength !== bytes ||
        !(packet.frames > 0 && packet.frames <= block) ||
        this.#credits[this.#write] !== undefined
      )
        throw new Error("Stereo pool overflow");
      this.#memory.set(new Uint8Array(packet.data), at);
      x.push(packet.frames);
      if (this.#skip) {
        x.skip(this.#skip);
        this.#partial = this.#skip;
        this.#skip = 0;
      }
      this.#credits[this.#write] = packet.data;
      this.#write = (this.#write + 1) % this.#options.depth;
    } else {
      this.#eof = true;
    }
    this.#tryStart();
  }

  #tryStart(): void {
    if (
      (this.#mode === "prime" || this.#mode === "buffering") &&
      (this.#eof || this.#api.queued() >= this.#options.prime * block)
    ) {
      this.#mode = "playing";
      this.#notice("playing");
    }
  }

  override process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    if (this.#closed) return false;
    if (this.#mode === "idle" || this.#mode === "prime") return true;
    const l = outputs[0]?.[0],
      r = outputs[0]?.[1];
    if (l === undefined || l.length !== r?.length) throw new Error("Expected stereo output");
    const x = this.#api;
    this.#unreported += l.length;
    if (this.#mode === "buffering") {
      x.wait(l.length);
      if (this.#unreported >= sampleRate / 5) this.#notice("meter");
      return true;
    }
    const draining = this.#eof;
    const depleted = !draining && x.queued() < l.length;
    for (let at = 0; at < l.length; at += block) {
      const n = Math.min(l.length - at, block);
      const valid = Math.min(n, x.queued());
      const address = x.pull(n, draining ? 1 : 0);
      if (n !== this.#left.length) {
        this.#left = new Float32Array(x.memory.buffer, address, n);
        this.#right = new Float32Array(x.memory.buffer, address + block * 4, n);
      }
      l.set(this.#left, at);
      r.set(this.#right, at);
      this.#played += valid;
      this.#partial += valid;
      if (this.#partial >= block) {
        this.#partial -= block;
        const credit = this.#credits[this.#read];
        if (credit === undefined || this.#port === undefined) throw new Error("Missing audio credit");
        this.#credits[this.#read] = undefined;
        this.#read = (this.#read + 1) % this.#options.depth;
        this.#port.postMessage(credit, [credit]);
      }
    }
    if (depleted) {
      this.#mode = "buffering";
      this.#notice("buffering");
    } else if (draining && x.queued() === 0) {
      this.#notice("ended");
      this.#stop();
    } else if (this.#unreported >= sampleRate / 5) {
      this.#notice("meter");
    }
    return true;
  }
}
registerProcessor("midi-stereo", Stereo);
