import { queueSize } from "./protocol.ts";
import type { Control, Failure, Meter, Notice, Output, Reply, Request, Resources, Tag } from "./protocol.ts";

export type State =
  | "empty"
  | "preparing"
  | "bank-ready"
  | "ready"
  | "seeking"
  | "buffering"
  | "interrupted"
  | "playing"
  | "paused"
  | "ended"
  | "failed"
  | "disposed";
export type { Failure };
export interface PlayerError extends Error {
  readonly code: Failure;
}
export interface PlaybackStats extends Meter, Resources {
  readonly sampleRate: number;
  readonly durationFrames: number;
}
export interface Pair {
  readonly soundFont: ArrayBuffer;
  readonly midi: ArrayBuffer;
}
export interface MidiPlayer {
  readonly state: State;
  readonly volume: number;
  activate(): Promise<void>;
  clearSoundFont(options?: { readonly forgetMidi?: boolean }): Promise<void>;
  setSoundFont(sf3: ArrayBuffer): Promise<void>;
  setMidi(midi: ArrayBuffer): Promise<void>;
  play(input?: Pair): Promise<void>;
  pause(): Promise<void>;
  seek(seconds: number): Promise<void>;
  setVolume(gain: number): Promise<void>;
  stats(): PlaybackStats;
  dispose(): Promise<void>;
}

function failure(code: Failure, message: string, cause?: unknown): PlayerError {
  return Object.assign(new Error(message, { cause }), { code });
}
function abort(): DOMException {
  return new DOMException("Playback superseded", "AbortError");
}
function validate(value: unknown, limit: number): asserts value is ArrayBuffer {
  if (!(value instanceof ArrayBuffer) || value.detached || !value.byteLength || value.byteLength > limit)
    throw failure("input", "Expected a nonempty, bounded ArrayBuffer");
}
function snapshot(data: ArrayBuffer): ArrayBuffer {
  validate(data, 8 << 20);
  return new Uint8Array(data).slice().buffer;
}
function take(data: ArrayBuffer): ArrayBuffer {
  validate(data, 256 << 20);
  try {
    return ArrayBuffer.prototype.transferToFixedLength.call(data);
  } catch (cause) {
    throw failure("input", "The SoundFont must be transferable", cause);
  }
}

const empty: PlaybackStats = {
  sampleRate: 0,
  durationFrames: 0,
  renderedFrames: 0,
  underruns: 0,
  missingFrames: 0,
  minimumQueuedFrames: null,
  playedFrames: 0,
  peakDecodedBytes: 0,
  peakPinnedBytes: 0,
  wasmBytes: 0,
  cacheHits: 0,
  cacheMisses: 0,
  discarded: 0,
  saturatedVelocities: 0,
  longestRenderMs: 0,
  longestPredictionMs: 0,
};

interface Command {
  readonly kind: "bank" | "song" | "play" | "pause" | "seek";
  readonly result: PromiseWithResolvers<void>;
  timer: number;
}

export function createPlayer(options?: {
  /** Full-scale multiplier from 1 to 64, before peak protection. True selects 2×. */
  readonly boost?: boolean | number;
  readonly onProgress?: (stats: PlaybackStats) => void;
  readonly onState?: (state: State) => void;
  readonly onError?: (error: PlayerError) => void;
}): MidiPlayer {
  let state: State = "empty";
  const requested = options?.boost;
  const boost = requested === true ? 2 : requested === false || requested === undefined ? 1 : requested;
  if (!Number.isFinite(boost) || boost < 1 || boost > 64)
    throw failure("input", "Boost must be a finite multiplier from 1 to 64");
  let gain = 1;
  let stats = empty;
  let audio: AudioContext | undefined;
  let wake: PromiseWithResolvers<void> | undefined;
  let wakeTimer: number | undefined;
  let unlocked = false;
  let modules: Promise<WebAssembly.Module> | undefined;
  let worker: Worker | undefined;
  let node: AudioWorkletNode | undefined;
  let binding: PromiseWithResolvers<void> | undefined;
  let connected = false;
  let buffering = false;
  let refillTimer: number | undefined;
  let sink: WebAssembly.Module | undefined;
  let midi: ArrayBuffer | undefined;
  let wantsPlay = false;
  let prepared = false;
  let pending: Command | undefined;
  let closing: Promise<void> | undefined;
  let bank = 0;
  let song = 0;
  let seq = 0;

  function progress(): void {
    if (!options?.onProgress) return;
    const snapshot = Object.freeze(stats);
    queueMicrotask(() => {
      if (stats === snapshot && state !== "disposed") options.onProgress?.(snapshot);
    });
  }
  function live(): void {
    if (state === "disposed") throw failure("disposed", "Create a new MIDI player");
  }
  function transition(next: State): void {
    if (state === next) return;
    state = next;
    // An observer can issue a new command, but cannot interrupt this transition.
    queueMicrotask(() => {
      if (state !== "disposed" || next === "disposed") options?.onState?.(next);
    });
  }
  function tag(): Tag {
    return { bank, song, seq };
  }
  function matches(t: Tag): boolean {
    return t.bank === bank && t.song === song && t.seq === seq;
  }

  function activate(): Promise<void> {
    if (state === "disposed") return Promise.reject(failure("disposed", "Create a new MIDI player"));
    if (wake !== undefined) return wake.promise;
    const request: PromiseWithResolvers<void> = Promise.withResolvers();
    wake = request;
    function finish(error?: PlayerError): void {
      if (wake !== request) return;
      wake = undefined;
      window.clearTimeout(wakeTimer);
      if (error === undefined) {
        unlocked = true;
        request.resolve();
      } else request.reject(error);
    }
    try {
      if (!audio) {
        const context = new AudioContext({ latencyHint: "playback" });
        audio = context;
        context.onstatechange = () => {
          if (audio !== context || !connected || !wantsPlay) return;
          if (context.state === "closed") {
            fail(failure("output", "Audio context closed"));
          } else if (context.state !== "running") {
            transition("interrupted");
          } else if (state === "interrupted") {
            transition(buffering ? "buffering" : "playing");
          }
        };
      }
      wakeTimer = window.setTimeout(() => {
        finish(failure("activation", "Audio did not start. Try another click."));
      }, 3000);
      void audio.resume().then(
        () => {
          finish();
        },
        (cause: unknown) => {
          finish(failure("activation", "Allow audio and try again", cause));
        },
      );
    } catch (cause) {
      finish(failure("activation", "Cannot open the audio device", cause));
    }
    return request.promise;
  }

  function releaseSong(): void {
    window.clearTimeout(refillTimer);
    buffering = false;
    if (!binding) return;
    binding.resolve();
    binding = undefined;
    if (connected) node?.disconnect();
    connected = false;
    node?.port.postMessage({ type: "stop" } satisfies Control);
  }
  function releaseNode(): void {
    releaseSong();
    const active = node;
    node = undefined;
    if (active === undefined) return;
    active.onprocessorerror = null;
    active.port.onmessage = null;
    active.port.onmessageerror = null;
    active.port.postMessage({ type: "close" } satisfies Control);
    active.port.close();
  }
  function releaseBank(): void {
    bank++;
    prepared = false;
    releaseSong();
    worker?.terminate();
    worker = undefined;
    sink = undefined;
  }
  function settle(error?: Error): void {
    const cmd = pending;
    pending = undefined;
    if (cmd === undefined) return;
    window.clearTimeout(cmd.timer);
    if (error === undefined) cmd.result.resolve();
    else cmd.result.reject(error);
  }
  function fail(error: PlayerError): void {
    const notify = pending === undefined;
    if (error.code === "midi" && prepared) {
      releaseSong();
      midi = undefined;
      wantsPlay = false;
      transition("bank-ready");
    } else {
      releaseBank();
      if (error.code === "output" || error.code === "timeout") releaseNode();
      transition("failed");
    }
    settle(error);
    if (notify) options?.onError?.(error);
  }
  function deadline(): number {
    return window.setTimeout(() => {
      fail(failure("timeout", "MIDI preparation timed out. Reload the bank."));
    }, 30000);
  }
  function begin(kind: Command["kind"]): Command {
    settle(abort());
    seq++;
    pending = { kind, result: Promise.withResolvers(), timer: deadline() };
    return pending;
  }
  function post(message: Request, transfer: Transferable[] = []): void {
    if (!worker) throw failure("state", "Load a SoundFont first");
    worker.postMessage(message, transfer);
  }

  function suspend(id: Tag): void {
    // Submit suspension before notifying the caller. A subsequent resume
    // is ordered after it even when the context still reads "running".
    void audio?.suspend().catch((cause: unknown) => {
      if (matches(id)) fail(failure("output", "Cannot suspend audio", cause));
    });
  }

  function notice(data: Notice): void {
    if (!binding || data.bank !== bank || data.song !== song) return;
    // Binding is per song; a play command can already have a newer sequence.
    if (!matches(data) && data.type !== "bound" && data.type !== "ended") return;
    const { underruns, missingFrames, minimumQueuedFrames, playedFrames } = data.meter;
    const minimum = stats.minimumQueuedFrames;
    stats = {
      ...stats,
      playedFrames,
      underruns,
      missingFrames,
      minimumQueuedFrames:
        minimum === null || minimumQueuedFrames === null
          ? (minimum ?? minimumQueuedFrames)
          : Math.min(minimum, minimumQueuedFrames),
    };
    progress();
    if (data.type === "bound") {
      binding.resolve();
      return;
    }
    if (data.type === "meter") return;
    const next = data.type;
    window.clearTimeout(refillTimer);
    buffering = next === "buffering";
    if (next === "buffering") {
      transition(next);
      refillTimer = deadline();
      return;
    }
    transition(next);
    if (next === "playing") {
      settle();
      return;
    }
    wantsPlay = false;
    if (next === "ended") releaseSong();
    suspend(data);
    settle();
  }

  function createOutput(context: AudioContext, processorOptions: Output): AudioWorkletNode {
    const output = new AudioWorkletNode(context, "midi-stereo", {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      processorOptions,
    });
    output.onprocessorerror = output.port.onmessageerror = () => {
      if (node === output) fail(failure("output", "Audio processor stopped. Reload the bank."));
    };
    output.port.onmessage = ({ data }: MessageEvent<Notice>) => {
      if (node === output) notice(data);
    };
    return output;
  }

  function submitSong(): void {
    if (!audio || !sink || !midi) throw failure("state", "Both a bank and MIDI are required");
    releaseSong();
    song++;
    stats = { ...empty, sampleRate: audio.sampleRate };
    progress();
    const { prime, depth } = queueSize(audio.sampleRate);
    node ??= createOutput(audio, { module: sink, depth, prime, boost });
    binding = Promise.withResolvers();
    post({ ...tag(), type: "song", data: midi, depth });
  }

  function transport(type: "play" | "pause"): void {
    if (!node) throw failure("state", "Prepare a song first");
    const command = { ...tag(), type };
    // Neither pause nor resume waits behind a busy producer or its EOF.
    node.port.postMessage(command satisfies Control);
    post(command);
  }

  function start(): void {
    const id = tag();
    const current = binding;
    if (!current) {
      fail(failure("output", "Missing audio session"));
      return;
    }
    // A suspended context must resume before the worklet can acknowledge
    // reset. Never reconnect while it could still hold the previous song.
    void Promise.all([activate(), current.promise]).then(
      () => {
        if (!matches(id) || binding !== current) return;
        try {
          if (!wantsPlay) {
            suspend(id);
            transition("paused");
            settle();
            return;
          }
          if (!node || !audio) throw new Error("Missing audio output");
          if (!connected) {
            node.connect(audio.destination);
            connected = true;
          }
          transport("play");
        } catch (cause) {
          fail(failure("output", "Cannot connect audio output", cause));
        }
      },
      (cause: unknown) => {
        if (matches(id)) fail(failure("activation", "Cannot start audio. Try another click.", cause));
      },
    );
  }

  function receive(data: Reply): void {
    if (data.bank !== bank || data.song !== song) {
      if (data.type === "ready") data.port.close();
      return;
    }
    if (data.type === "resources") {
      if (pending?.kind === "seek" && data.resources.renderedFrames > stats.renderedFrames) {
        window.clearTimeout(pending.timer);
        pending.timer = deadline();
      }
      stats = {
        ...stats,
        ...data.resources,
        longestRenderMs: Math.max(stats.longestRenderMs, data.resources.longestRenderMs),
        longestPredictionMs: Math.max(stats.longestPredictionMs, data.resources.longestPredictionMs),
      };
      progress();
      return;
    }
    // A producer failure is terminal for this song even if a control
    // raced it. The bank and song checks above exclude obsolete failures.
    if (data.type === "error") {
      fail(failure(data.code, data.message));
      return;
    }
    if (data.seq !== seq) return;
    if (data.type === "bank-ready") {
      prepared = true;
      if (midi !== undefined) {
        submitSong();
        return;
      }
      transition("bank-ready");
    } else {
      if (!node || !binding) throw new Error("Missing audio output");
      const { port, duration, frame } = data;
      stats = { ...stats, durationFrames: duration, playedFrames: frame };
      progress();
      const seek = pending?.kind === "seek";
      node.port.postMessage({ ...tag(), type: "connect", port, frame, gain, seek } satisfies Control, [port]);
      if (wantsPlay) {
        start();
        return;
      }
      if (seek) suspend(data);
      transition(pending?.kind === "song" ? "ready" : "paused");
    }
    settle();
  }

  async function install(bytes: ArrayBuffer, cmd: Command): Promise<void> {
    try {
      await activate();
      if (pending !== cmd || !audio) return;
      const context = audio;
      modules ??= Promise.all([
        WebAssembly.compileStreaming(fetch(new URL("./midi_sink.wasm", import.meta.url))),
        context.audioWorklet.addModule(new URL("./sink.js", import.meta.url)),
      ]).then(([module]) => module);
      const module = await modules;
      if (pending !== cmd) return;
      sink = module;
      const active = new Worker(new URL("./render.js", import.meta.url), { type: "module" });
      worker = active;
      active.onmessage = ({ data }: MessageEvent<Reply>) => {
        if (worker !== active) return;
        try {
          receive(data);
        } catch (cause) {
          fail(failure("output", "Cannot connect audio output", cause));
        }
      };
      active.onerror = active.onmessageerror = () => {
        if (worker === active) fail(failure("output", "Renderer stopped. Reload the bank."));
      };
      post({ ...tag(), type: "bank", data: bytes, rate: context.sampleRate }, [bytes]);
    } catch (cause) {
      if (pending !== cmd) return;
      modules = undefined;
      fail(
        failure(
          unlocked ? "output" : "activation",
          unlocked ? "Cannot load the player modules" : "Allow audio and try another click",
          cause,
        ),
      );
    }
  }

  function replace(bytes: ArrayBuffer): Promise<void> {
    const cmd = begin("bank");
    releaseBank();
    stats = empty;
    transition("preparing");
    void install(bytes, cmd);
    return cmd.result.promise;
  }

  return {
    get state() {
      return state;
    },
    get volume() {
      return gain;
    },
    stats() {
      return Object.freeze({ ...stats });
    },
    activate,
    async clearSoundFont(clear) {
      live();
      if (clear?.forgetMidi) {
        midi = undefined;
        wantsPlay = false;
      }
      settle(abort());
      releaseBank();
      stats = empty;
      transition("empty");
      return Promise.resolve();
    },
    async setSoundFont(data) {
      live();
      if (!unlocked) throw failure("activation", "Call activate() in a user gesture first");
      return replace(take(data));
    },
    async setMidi(data) {
      live();
      if (!prepared) throw failure("state", "Wait for a bank before setting MIDI");
      const next = snapshot(data);
      const cmd = begin("song");
      wantsPlay = false;
      midi = next;
      transition("preparing");
      try {
        submitSong();
      } catch (cause) {
        fail(failure("output", "Cannot connect audio output", cause));
      }
      return cmd.result.promise;
    },
    async play(input) {
      live();
      if (input !== undefined) {
        const pair: unknown = input;
        if (pair === null || typeof pair !== "object") throw failure("input", "Expected a MIDI and SoundFont pair");
        const { midi: data, soundFont } = input;
        if (data === soundFont) throw failure("input", "MIDI and SoundFont buffers must be distinct");
        const next = snapshot(data);
        const bytes = take(soundFont);
        midi = next;
        wantsPlay = true;
        return replace(bytes);
      }
      if (state === "interrupted") return activate();
      if (pending?.kind === "seek") {
        wantsPlay = true;
        return pending.result.promise;
      }
      if (wantsPlay && pending !== undefined) return pending.result.promise;
      if (!prepared || !midi || state === "preparing") throw failure("state", "Prepare both MIDI and a bank first");
      if (wantsPlay && (state === "playing" || state === "buffering")) return;
      wantsPlay = true;
      const cmd = begin("play");
      if (state === "ended") {
        transition("preparing");
        try {
          submitSong();
        } catch (cause) {
          fail(failure("output", "Cannot replay MIDI", cause));
        }
      } else start();
      return cmd.result.promise;
    },
    async pause() {
      live();
      if (pending?.kind === "pause") return pending.result.promise;
      if (pending?.kind === "seek" && !connected) {
        // There is no output to drain. Don't make a replacement song wait
        // for a distant seek; the seek itself still owns its completion.
        wantsPlay = false;
        return;
      }
      if (!prepared || !midi || state === "preparing") throw failure("state", "Wait for a song before pausing");
      if (!wantsPlay) return;
      const cmd = begin("pause");
      wantsPlay = false;
      transport("pause");
      return cmd.result.promise;
    },
    async seek(seconds) {
      live();
      if (!prepared || !midi || !node || !stats.sampleRate || state === "preparing")
        throw failure("state", "Prepare a song before seeking");
      if (!Number.isFinite(seconds) || seconds < 0 || seconds > stats.durationFrames / stats.sampleRate)
        throw failure("input", "Seek time outside the score");
      const frame = Math.round(seconds * stats.sampleRate);
      const cmd = begin("seek");
      releaseSong();
      song++;
      binding = Promise.withResolvers();
      transition("seeking");
      post({ ...tag(), type: "seek", frame });
      return cmd.result.promise;
    },
    async setVolume(value) {
      live();
      if (!Number.isFinite(value) || value < 0 || value > 1)
        throw failure("input", "Volume must be a number from zero to one");
      gain = value;
      node?.port.postMessage({ type: "volume", gain } satisfies Control);
      return Promise.resolve();
    },
    dispose() {
      if (closing !== undefined) return closing;
      settle(abort());
      window.clearTimeout(wakeTimer);
      wake?.reject(abort());
      wake = undefined;
      releaseBank();
      releaseNode();
      modules = undefined;
      midi = undefined;
      transition("disposed");
      closing = audio?.close() ?? Promise.resolve();
      audio = undefined;
      return closing;
    },
  };
}
