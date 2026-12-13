import assert from "node:assert/strict";
import { it, type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { createPlayer } from "../../player/web/index.ts";
import { channels, chunk, type Reply, type Request } from "../../player/web/protocol.ts";

const rate = 48000;
const tail = 12032;

// Hold back the release and advance the audio clock independently of rendering.
function fixture(t: TestContext) {
  const clock = { time: 0, running: false };
  const output = { gain: { value: 1 }, connect: t.mock.fn(), disconnect: t.mock.fn() };
  class Source {
    buffer?: { length: number };
    onended?: () => void;
    startFrame = 0;
    offset = 0;
    stop = t.mock.fn();
    disconnect = t.mock.fn();
    connect(node: unknown) {
      assert.equal(node, output);
    }
    start(when: number, offset: number) {
      this.startFrame = Math.round(when * rate);
      this.offset = Math.round(offset * rate);
      sources.push(this);
    }
  }
  const sources: Source[] = [];
  class Context {
    sampleRate = rate;
    get currentTime() {
      return clock.time;
    }
    createGain = () => output;
    createBufferSource = () => new Source();
    createBuffer = (count: number, length: number) => {
      assert.equal(count, channels);
      return {
        length,
        copyToChannel(samples: Float32Array) {
          assert.equal(samples.length, length);
        },
      };
    };
    resume() {
      clock.running = true;
      return Promise.resolve();
    }
    suspend() {
      clock.running = false;
      return Promise.resolve();
    }
    close = () => this.suspend();
  }
  const songs: number[] = [];
  let receive: (message: Reply) => void;
  class Renderer {
    onmessage?: (event: { data: Reply }) => void;
    postMessage({ type, id }: Request) {
      if (type === "bank") {
        receive = (data) => {
          this.onmessage?.({ data });
        };
        queueMicrotask(() => {
          receive({ type: "bank-ready", id });
        });
      } else if (type === "song") {
        songs.push(id);
        receive({ type: "score", id, duration: chunk });
      }
    }
    terminate = t.mock.fn();
  }
  Object.assign(globalThis, { window: globalThis, AudioContext: Context, Worker: Renderer });
  const player = createPlayer();
  t.after(async () => {
    await player.dispose();
    for (const key of ["window", "AudioContext", "Worker"]) Reflect.deleteProperty(globalThis, key);
  });
  function send(index: number, part: "score" | "tail" | "length") {
    const id = songs[index];
    assert.ok(id !== undefined);
    if (part === "length") {
      receive({ type: "error", id, code: "length", message: "Over 256 MiB" });
      return;
    }
    const done = part === "tail";
    const frames = done ? tail : chunk;
    const resources = { ...player.stats(), renderedFrames: done ? chunk + tail : chunk };
    receive({ type: "pcm", id, frames, done, resources, data: new Float32Array(chunk * channels) });
  }
  const started = player.play({ soundFont: new ArrayBuffer(1), midi: new ArrayBuffer(1) });
  return { player, started, clock, sources, songs, send };
}

it("waits for the release, schedules adjacent frames and resumes the final tail only once", async (t) => {
  const { player, started, clock, sources, songs, send } = fixture(t);
  await setImmediate();
  send(0, "score");
  assert.equal(player.stats().renderedFrames, chunk);
  assert.equal(sources.length, 0);
  send(0, "tail");
  await started;
  const [first, last] = sources;
  assert.ok(first && last?.onended);
  assert.equal(last.startFrame, first.startFrame + chunk);
  assert.equal(last.buffer?.length, tail);
  clock.time = (last.startFrame + 64) / rate;
  await player.pause();
  await player.activate();
  assert.equal(clock.running, false);
  assert.equal(player.stats().playedFrames, chunk + 64);
  await player.play();
  assert.equal(clock.running, true);
  assert.equal(sources.length, 2);
  last.onended();
  assert.equal(player.state, "ended");
  await player.play();
  assert.equal(sources[2]?.buffer, first.buffer);
  assert.equal(songs.length, 1);
});

it("ignores cancelled renders, drops oversized audio and seeks without synthesizing again", async (t) => {
  const { player, started, sources, songs, send } = fixture(t);
  await setImmediate();
  send(0, "score");
  player.clearMidi();
  await assert.rejects(started, { name: "AbortError" });
  const oversized = player.setMidi(new ArrayBuffer(1));
  send(0, "tail");
  assert.equal(player.stats().renderedFrames, 0);
  send(1, "score");
  send(1, "length");
  await assert.rejects(oversized, { code: "length" });
  assert.equal(player.state, "bank-ready");
  const ready = player.setMidi(new ArrayBuffer(1));
  send(2, "score");
  send(2, "tail");
  await ready;
  await player.seek((chunk - 3) / rate);
  assert.equal(sources.length, 0);
  await player.play();
  const [first, last] = sources;
  assert.ok(first && last?.onended);
  assert.equal(first.offset, chunk - 3);
  assert.equal(last.startFrame - first.startFrame, 3);
  const obsolete = last.onended;
  await player.seek(0);
  obsolete();
  assert.equal(player.state, "playing");
  assert.equal(songs.length, 3);
});
