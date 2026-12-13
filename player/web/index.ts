import { channels, chunk, maxFrames } from "./protocol.ts";
import type { Failure, Reply, Request, Resources } from "./protocol.ts";

export type State =
  | "empty"
  | "preparing"
  | "bank-ready"
  | "ready"
  | "seeking"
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
export interface PlaybackStats extends Resources {
  readonly playedFrames: number;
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
  clearMidi(): void;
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
  readonly id: number;
  readonly kind: "bank" | "song" | "play" | "pause" | "seek";
  readonly result: PromiseWithResolvers<void>;
  timer: number;
}

interface Schedule {
  readonly sources: AudioBufferSourceNode[];
  readonly originFrame: number;
  readonly offset: number;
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
  let volume: GainNode | undefined;
  let worker: Worker | undefined;
  let midi: ArrayBuffer | undefined;
  let prepared = false;
  let wantsPlay = false;
  let pending: Command | undefined;
  let closing: Promise<void> | undefined;
  let sequence = 0;
  const buffers: AudioBuffer[] = [];
  let stored = 0;
  let schedule: Schedule | undefined;
  let ticker: number | undefined;

  function snapshotStats(): PlaybackStats {
    if (schedule && audio) {
      const frame = Math.round(audio.currentTime * stats.sampleRate) - schedule.originFrame;
      const playedFrames = Math.min(stored, Math.max(schedule.offset, frame));
      if (playedFrames !== stats.playedFrames) stats = { ...stats, playedFrames };
    }
    return Object.freeze(stats);
  }

  function progress(): void {
    if (!options?.onProgress) return;
    const current = snapshotStats();
    queueMicrotask(() => {
      if (stats === current && state !== "disposed") options.onProgress?.(current);
    });
  }

  function live(): void {
    if (state === "disposed") throw failure("disposed", "Create a new MIDI player");
  }

  function transition(next: State): void {
    if (state === next) return;
    state = next;
    window.clearInterval(ticker);
    if (next === "playing" && options?.onProgress) ticker = window.setInterval(progress, 100);
    queueMicrotask(() => {
      if (state === next) options?.onState?.(next);
    });
  }

  function activate(): Promise<void> {
    if (state === "disposed") return Promise.reject(failure("disposed", "Create a new MIDI player"));
    // An already unlocked, deliberately suspended graph belongs to play(),
    // not to an activation gesture for a future download.
    if (schedule && !wantsPlay) return Promise.resolve();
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
        volume = context.createGain();
        volume.gain.value = gain;
        volume.connect(context.destination);
        context.onstatechange = () => {
          if (audio !== context) return;
          if (context.state === "closed") {
            audio = undefined;
            volume = undefined;
            unlocked = false;
            fail(failure("output", "Audio context closed"));
            return;
          }
          if (!schedule || !wantsPlay) return;
          if (context.state !== "running") {
            transition("interrupted");
          } else if (state === "interrupted") {
            transition("playing");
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

  function stop(): void {
    if (!schedule) return;
    const { sources } = schedule;
    schedule = undefined;
    for (const source of sources) {
      source.onended = null;
      source.stop();
      source.disconnect();
    }
  }

  function releaseSong(): void {
    if (prepared && pending && state === "preparing") {
      worker?.postMessage({ type: "cancel", id: pending.id } satisfies Request);
    }
    stop();
    buffers.length = 0;
    stored = 0;
    stats = empty;
  }

  function releaseBank(): void {
    worker?.terminate();
    worker = undefined;
    prepared = false;
    releaseSong();
  }

  function settle(error?: Error): void {
    const cmd = pending;
    pending = undefined;
    if (!cmd) return;
    window.clearTimeout(cmd.timer);
    if (error === undefined) cmd.result.resolve();
    else cmd.result.reject(error);
  }

  function fail(error: PlayerError): void {
    const notify = pending === undefined;
    if ((error.code === "midi" || error.code === "length") && prepared) {
      releaseSong();
      midi = undefined;
      wantsPlay = false;
      transition("bank-ready");
    } else {
      releaseBank();
      transition("failed");
    }
    settle(error);
    if (notify) options?.onError?.(error);
  }

  function deadline(): number {
    return window.setTimeout(() => {
      fail(failure("timeout", "MIDI operation stalled. Reload the bank."));
    }, 30000);
  }

  function begin(kind: Command["kind"]): Command {
    settle(abort());
    pending = { kind, id: ++sequence, result: Promise.withResolvers(), timer: deadline() };
    return pending;
  }

  function post(message: Request, transfer: Transferable[] = []): void {
    if (!worker) throw failure("state", "Load a SoundFont first");
    worker.postMessage(message, transfer);
  }

  // A source is single-use, its AudioBuffer is not. Build the graph before
  // sampling the clock, then schedule every boundary from integer frames.
  function scheduleFrom(context: AudioContext, output: GainNode, offset: number): void {
    const sources: AudioBufferSourceNode[] = [];
    // Only the last buffer can be short, even when seeking near a seam.
    const index = Math.floor(offset / chunk);
    let skipped = index * chunk;
    let started = 0;
    try {
      for (const buffer of buffers.slice(index)) {
        const source = context.createBufferSource();
        sources.push(source);
        source.buffer = buffer;
        source.connect(output);
      }
      const last = sources.at(-1);
      if (!last) throw new Error("No remaining audio");
      const rate = context.sampleRate;
      const originFrame = Math.ceil(context.currentTime * rate) + Math.ceil(rate * 0.03) - offset;
      const active = { sources, originFrame, offset };
      last.onended = () => {
        if (schedule !== active) return;
        schedule = undefined;
        last.onended = null;
        for (const source of sources) source.disconnect();
        stats = { ...stats, playedFrames: stored };
        wantsPlay = false;
        progress();
        transition("ended");
        settle();
      };
      for (const source of sources) {
        const buffer = source.buffer;
        if (!buffer) throw new Error("Missing audio buffer");
        const first = Math.max(skipped, offset);
        source.start((originFrame + first) / rate, (first - skipped) / rate);
        started++;
        skipped += buffer.length;
      }
      schedule = active;
    } catch (error) {
      for (const [i, source] of sources.entries()) {
        source.onended = null;
        if (i < started) source.stop();
        source.disconnect();
      }
      throw error;
    }
  }

  function start(cmd: Command): void {
    void activate().then(
      () => {
        if (pending !== cmd) return;
        try {
          if (!wantsPlay) {
            transition("paused");
            settle();
            return;
          }
          if (!audio || !volume) throw new Error("Missing audio context");
          if (!schedule) scheduleFrom(audio, volume, stats.playedFrames);
          transition("playing");
          progress();
          settle();
        } catch (cause) {
          fail(failure("output", "Cannot schedule audio", cause));
        }
      },
      (cause: unknown) => {
        if (pending === cmd) fail(failure("activation", "Cannot start audio. Try another click.", cause));
      },
    );
  }

  function submitSong(cmd: Command): void {
    if (!audio || !midi) throw failure("state", "Both a bank and MIDI are required");
    stats = { ...empty, sampleRate: audio.sampleRate };
    post({ type: "song", id: cmd.id, data: midi, boost });
  }

  function receive(data: Reply): void {
    const cmd = pending;
    if (!cmd || cmd.id !== data.id) return;
    if (data.type === "error") {
      fail(failure(data.code, data.message));
      return;
    }
    if (data.type === "bank-ready" || data.type === "score" || data.resources.renderedFrames > stats.renderedFrames) {
      window.clearTimeout(cmd.timer);
      cmd.timer = deadline();
    }
    if (data.type === "bank-ready") {
      prepared = true;
      if (midi) submitSong(cmd);
      else {
        transition("bank-ready");
        settle();
      }
      return;
    }
    if (data.type === "score") {
      stats = { ...stats, durationFrames: data.duration };
    } else {
      stats = { ...stats, ...data.resources };
      if (data.type === "pcm") {
        const { frames, done } = data;
        if (
          !audio ||
          frames < 0 ||
          frames > chunk ||
          (!done && frames !== chunk) ||
          data.data.length !== channels * chunk ||
          stored + frames !== stats.renderedFrames ||
          stored + frames > maxFrames
        )
          throw new Error("Invalid rendered audio");
        if (frames) {
          const buffer = audio.createBuffer(channels, frames, audio.sampleRate);
          for (let c = 0; c < channels; c++) {
            buffer.copyToChannel(data.data.subarray(c * chunk, c * chunk + frames), c);
          }
          buffers.push(buffer);
          stored += frames;
        }
        if (done) {
          if (stored <= stats.durationFrames) throw new Error("Missing release tail");
          progress();
          if (wantsPlay) start(cmd);
          else {
            transition(cmd.kind === "song" ? "ready" : "paused");
            settle();
          }
          return;
        }
      }
    }
    progress();
    post({ type: "next", id: cmd.id });
  }

  async function install(bytes: ArrayBuffer, cmd: Command): Promise<void> {
    try {
      await activate();
      if (pending !== cmd || !audio) return;
      const active = new Worker(new URL("./render.js", import.meta.url), { type: "module" });
      worker = active;
      active.onmessage = ({ data }: MessageEvent<Reply>) => {
        if (worker !== active) return;
        try {
          receive(data);
        } catch (cause) {
          fail(failure("output", "Cannot prepare rendered audio", cause));
        }
      };
      active.onerror = active.onmessageerror = () => {
        if (worker === active) fail(failure("output", "Renderer stopped. Reload the bank."));
      };
      post({ type: "bank", id: cmd.id, data: bytes, rate: audio.sampleRate }, [bytes]);
    } catch (cause) {
      if (pending !== cmd) return;
      fail(
        failure(
          unlocked ? "output" : "activation",
          unlocked ? "Cannot load the renderer" : "Allow audio and try another click",
          cause,
        ),
      );
    }
  }

  function replace(bytes: ArrayBuffer): Promise<void> {
    releaseBank();
    const cmd = begin("bank");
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
    stats: snapshotStats,
    activate,
    async clearSoundFont(clear) {
      live();
      if (clear?.forgetMidi) {
        midi = undefined;
        wantsPlay = false;
      }
      settle(abort());
      releaseBank();
      transition("empty");
      return Promise.resolve();
    },
    async setSoundFont(data) {
      live();
      if (!unlocked) throw failure("activation", "Call activate() in a user gesture first");
      return replace(take(data));
    },
    clearMidi() {
      live();
      if (!prepared) throw failure("state", "Wait for a bank before clearing MIDI");
      releaseSong();
      settle(abort());
      midi = undefined;
      wantsPlay = false;
      transition("bank-ready");
    },
    async setMidi(data) {
      live();
      if (!prepared) throw failure("state", "Wait for a bank before setting MIDI");
      const next = snapshot(data);
      releaseSong();
      const cmd = begin("song");
      wantsPlay = false;
      midi = next;
      transition("preparing");
      try {
        submitSong(cmd);
      } catch (cause) {
        fail(failure("output", "Cannot prepare MIDI", cause));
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
      if (pending && wantsPlay) return pending.result.promise;
      if (!prepared || !midi || state === "preparing") {
        throw failure("state", "Prepare both MIDI and a bank first");
      }
      if (wantsPlay && state === "playing") return;
      if (state === "ended") stats = { ...stats, playedFrames: 0 };
      wantsPlay = true;
      const cmd = begin("play");
      start(cmd);
      return cmd.result.promise;
    },
    async pause() {
      live();
      if (pending?.kind === "pause") return pending.result.promise;
      if (state === "preparing" && midi !== undefined) {
        wantsPlay = false;
        return;
      }
      if (!prepared || !midi || !audio) throw failure("state", "Wait for a song before pausing");
      if (!wantsPlay) return;
      wantsPlay = false;
      const cmd = begin("pause");
      // Keep the exact scheduled frame, even if currentTime is rounded for
      // privacy. A superseded pause must not suspend a later play request.
      const context = audio;
      const suspended = wake
        ? wake.promise.then(() => (pending === cmd ? context.suspend() : undefined))
        : context.suspend();
      void suspended.then(
        () => {
          if (pending !== cmd) return;
          progress();
          transition("paused");
          settle();
        },
        (cause: unknown) => {
          if (pending === cmd) fail(failure("output", "Cannot pause audio", cause));
        },
      );
      return cmd.result.promise;
    },
    async seek(seconds) {
      live();
      if (!prepared || !midi || !stored || state === "preparing")
        throw failure("state", "Prepare a song before seeking");
      if (!Number.isFinite(seconds) || seconds < 0 || seconds > stats.durationFrames / stats.sampleRate)
        throw failure("input", "Seek time outside the score");
      const cmd = begin("seek");
      stop();
      stats = { ...stats, playedFrames: Math.round(seconds * stats.sampleRate) };
      progress();
      if (wantsPlay) {
        transition("seeking");
        start(cmd);
      } else {
        transition("paused");
        settle();
      }
      return cmd.result.promise;
    },
    async setVolume(value) {
      live();
      if (!Number.isFinite(value) || value < 0 || value > 1)
        throw failure("input", "Volume must be a number from zero to one");
      gain = value;
      if (audio && volume) {
        const now = audio.currentTime;
        const param = volume.gain;
        const current = param.value;
        param.cancelScheduledValues(now);
        const ramp = schedule && wantsPlay;
        param.setValueAtTime(ramp ? current : gain, now);
        if (ramp) param.linearRampToValueAtTime(gain, now + 0.005);
      }
      return Promise.resolve();
    },
    dispose() {
      if (closing !== undefined) return closing;
      settle(abort());
      window.clearTimeout(wakeTimer);
      wake?.reject(abort());
      wake = undefined;
      releaseBank();
      volume?.disconnect();
      volume = undefined;
      midi = undefined;
      transition("disposed");
      closing = audio?.close() ?? Promise.resolve();
      audio = undefined;
      return closing;
    },
  };
}
