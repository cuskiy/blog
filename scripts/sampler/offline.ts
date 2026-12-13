// Opt-in only: Node hosts the two production WASM ABIs, never an audio device.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { assertModule, block, channels, queueSize } from "../../player/web/protocol.ts";
import { catalog, musicBoost } from "../../src/lib/assets.ts";

const rate = 48000;
const frames = 192 * block;
const budget = 512;
const tolerance = 1e-5;

function score(): Uint8Array {
  // 96 ticks per half-second. Four separated attacks, then a sustained chord.
  const events = [0, 0xc0, 0];
  for (const velocity of [32, 64, 96, 120]) {
    events.push(0, 0x90, 60, velocity, 72, 0x80, 60, 0, 24, 0xb0, 11, 127);
  }
  events.push(0, 0xb0, 64, 127);
  for (const key of [48, 55, 64, 72]) events.push(0, 0x90, key, 84);
  events.push(96, 0xb0, 123, 0, 96, 0xb0, 64, 0, 96, 0xff, 47, 0);
  assert(events.length < 128);
  return Uint8Array.of(
    ...Buffer.from("MThd"),
    0,
    0,
    0,
    6,
    0,
    0,
    0,
    1,
    0,
    96,
    ...Buffer.from("MTrk"),
    0,
    0,
    0,
    events.length,
    ...events,
  );
}

function render(dir: string, id: string, boosted: boolean) {
  const bank = catalog.banks.find((b) => b.id === id);
  assert(bank);
  const open = (name: string) => {
    const module = new WebAssembly.Module(readFileSync(join(dir, name + ".wasm")));
    assert.deepEqual(WebAssembly.Module.imports(module), []);
    return new WebAssembly.Instance(module).exports;
  };
  const synth = open("midi_render");
  const sink = open("midi_sink");
  assertModule(synth, [
    "input",
    "bank",
    "song",
    "block_size",
    "duration",
    "render",
    "predict",
    "stat",
    "error_ptr",
    "error_size",
  ]);
  assertModule(sink, ["init", "reserve", "volume", "push", "pull", "missing", "gaps", "queued"]);
  const check = (n: number) => {
    if (n < 0)
      throw new Error(
        new TextDecoder().decode(new Uint8Array(synth.memory.buffer, synth.error_ptr(), synth.error_size())),
      );
    return n;
  };
  const load = (bytes: Uint8Array) => {
    const offset = check(synth.input(bytes.length));
    new Uint8Array(synth.memory.buffer, offset, bytes.length).set(bytes);
  };
  assert.equal(synth.block_size(), block);
  load(readFileSync(join("static/soundfont", bank.file)));
  check(synth.bank(rate, budget));
  load(score());
  const src = check(synth.song());
  assert.equal(synth.duration(), rate * 3.5);
  const gain = boosted ? musicBoost : 1;
  const { depth, prime } = queueSize(rate);
  sink.init(depth, rate, gain);
  sink.volume(1, 0);
  const memory = () => [synth.memory.buffer.byteLength, sink.memory.buffer.byteLength];
  const initial = memory();
  const raw = new Float32Array(synth.memory.buffer, src, channels * block);
  const out = new Float32Array(frames * channels);
  let written = 0;
  let peak = 0;
  for (let i = 0; i < frames; i += 128) {
    while (written < frames && sink.queued() < prime * block) {
      check(synth.predict(rate * 2));
      assert.equal(check(synth.render()), block);
      const ptr = sink.reserve();
      assert(ptr > 0);
      for (const x of raw) peak = Math.max(peak, Math.abs(x));
      new Float32Array(sink.memory.buffer, ptr, raw.length).set(raw);
      sink.push(block);
      written += block;
    }
    const ptr = sink.pull(128, 0);
    for (let c = 0; c < channels; c++) {
      out.set(new Float32Array(sink.memory.buffer, ptr + c * block * 4, 128), frames * c + i);
    }
  }
  assert.deepEqual(memory(), initial);
  assert.equal(sink.queued(), 0);
  assert.equal(sink.gaps(), 0);
  assert.equal(sink.missing(), 0);
  const decoded = synth.stat(0),
    pinned = synth.stat(1);
  assert(pinned > 0 && pinned <= decoded && decoded <= budget * 2 ** 20);
  assert(Number.isFinite(peak));
  const segments = [];
  for (let start = 0; start < frames; start += rate / 2) {
    const length = Math.min(frames - start, rate / 2);
    const levels = [0, 1].map((c) => {
      const begin = frames * c + start;
      const samples = out.subarray(begin, begin + length);
      let energy = 0,
        maximum = 0;
      for (const x of samples) {
        assert(Number.isFinite(x) && Math.abs(x) <= 0.98001);
        energy += x * x;
        maximum = Math.max(maximum, Math.abs(x));
      }
      return { peak: maximum, energy, rms: Math.sqrt(energy / length) };
    });
    segments.push(levels);
  }
  const onset = [0, 1].map((c) => out.subarray(frames * c, frames * (c + 1)).findIndex((x) => Math.abs(x) > 1e-8));
  assert(onset.every((x) => x >= 0 && x < rate / 2));
  console.error(
    JSON.stringify({
      dir,
      id,
      boosted,
      frames,
      gain,
      peak,
      onset,
      segments,
      decoded,
      pinned,
      memory: initial,
      missing: sink.missing(),
      gaps: sink.gaps(),
      nonfinite: 0,
      overflow: 0,
    }),
  );
  const header = Float32Array.of(gain, peak);
  process.stdout.write(Buffer.from(header.buffer));
  process.stdout.write(Buffer.from(out.buffer));
}

function run(dir: string, id: string, boosted: boolean) {
  const bytes = execFileSync(process.execPath, [import.meta.filename, dir, id, String(boosted)], {
    timeout: 10000,
    killSignal: "SIGKILL",
    maxBuffer: 4 << 20,
    stdio: ["ignore", "pipe", "inherit"],
  });
  assert.equal(bytes.length, (2 + channels * frames) * 4);
  const [gain, peak] = new Float32Array(bytes.buffer, bytes.byteOffset, 2);
  assert(gain !== undefined && peak !== undefined);
  return { gain, peak, pcm: new Float32Array(bytes.buffer, bytes.byteOffset + 8, channels * frames) };
}

function compare(a: Float32Array, b: Float32Array, factor = 1) {
  assert.equal(a.length, b.length);
  let error = 0;
  for (const [i, sample] of a.entries()) {
    const other = b[i];
    assert(other !== undefined);
    error = Math.max(error, Math.abs(sample * factor - other));
  }
  assert(error <= tolerance, `PCM error ${error}`);
  return error;
}

const [release, scalar, mode] = process.argv.slice(2);
assert(release && scalar, "usage: node scripts/sampler/offline.ts RELEASE_DIR SCALAR_DIR");
if (mode !== undefined) render(release, scalar, mode === "true");
else {
  for (const { id } of catalog.banks) {
    const pair = (boosted: boolean) => {
      const a = run(release, id, boosted);
      const b = run(scalar, id, boosted);
      assert.equal(a.gain, b.gain);
      console.log({ id, boosted, scalarError: compare(a.pcm, b.pcm) });
      return a;
    };
    const raw = pair(false);
    const amplified = pair(true);
    assert.equal(raw.gain, 1);
    assert.equal(amplified.gain, musicBoost);
    assert.equal(raw.peak, amplified.peak);
    const protectedPeak = raw.peak * musicBoost;
    console.log({
      id,
      protectedPeak,
      gainError: protectedPeak < 0.98 ? compare(raw.pcm, amplified.pcm, musicBoost) : "peak protection active",
    });
  }
}
