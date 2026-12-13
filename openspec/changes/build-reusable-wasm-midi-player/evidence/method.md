# Playback verification protocol

The original executable and site manifests below identify the rejected
baseline. [R1](candidate-revised.txt) was not sent to the real-time gate because
of [replacement growth](residency.md). Use the [R2 manifest](r2-manifest.txt)
for the independent candidate trial.
The same playback procedure applies. Check the manifest both before and
after running, use a new profile and refuse to append to prior results.
A supplementary public-stats observer samples changes every 200 ms
and a Node observer records browser-tree resource counters every two
seconds. Neither changes the musical clock or supplies audio.

Local working-tree inputs are identified by [MIDI and bank hashes](media)
and [ordered tracks](tracks.json). Compare the SHA-256 of index.js,
render.js, sink.js, midi_render.wasm and midi_sink.wasm to the first five
entries of the [pinned manifest](runtime-pinned.txt). Packaging, notices
and declarations are compared separately against the actual release
[site manifest](site-manifest.txt). This is a recipe, not a pass report.

## Browser matrix

1. Use a separate profile under a temporary directory. On Linux aarch64,
   run Firefox 161.0.1 with -no-remote -headless -profile and a local
   WebDriver BiDi port. Set media.cubeb.force_mock_context=true,
   media.cubeb.backend=dummy, media.autoplay.default=0 and
   media.volume_scale="0.0". Measure the application bus before device
   output. Mock cubeb in this environment runs at 48000 Hz. Do not infer
   physical device performance, focus or audibility from headless mode.
2. Serve an isolated static page, external module, media and local player
   companions from a loopback origin. Use application/wasm, no service
   worker or isolation headers. One new player per bank, two visible
   windows. Capture performance.now() at state notifications and errors.
   Connect a parallel AnalyserNode (fftSize 4096) at the destination edge
   using the original connect method; do not redirect or replace the
   output. Use a trusted BiDi pointer click to activate each context.
3. In each window play faded-bk, three, experience, the-day-you-went-away,
   ost, thesoundofsilence, minecraft, faded, haggstorm and hometown first.
   Follow with the remaining songs in catalog order. Fetch each MIDI
   before the timer. Include bank fetch and play(pair) on the first
   item; thereafter use setMidi then play, retaining bank and cache.
   Do not seek, skip rests, accelerate playback, shorten tails, pause or
   force completion. Allow 30 min per song. Sample the analyser every
   70 ms until the ended callback; record first absolute sample over
   1e-5 and maximum observed magnitude. The downmix and sampling interval
   make this evidence of signal, not a sample-exact peak meter.
4. Read stats at completion before loading another score. Store a row
   per attempt, even on failure. Times are milliseconds: started and
   first are relative to the timer in step 3; events are document-relative.
   Expect preparing, optional ready, playing and a single ended, no errors,
   active time consistent with playedFrames/rate, nonzero signal, zero
   underruns and zero missing frames. The minimum excludes deliberate
   drain. Check all 98 keys, not just row count or process exit code.
   A failure requires investigation and new trials, not removal of
   adverse evidence. Controlled repeat trials must use the same media,
   rate, real-time transport, memory budget and runtime digests.

## Cross-checks

- Compare [offline and versioning trials](host.md) separately. Fetch and
  hash all 49 MIDI offline; exercise previously unheard songs. A server
  disconnection tests network independence, not CPU or audio quality.
- For an independent frame-count check, instantiate the pinned production
  renderer without an audio device. In a fresh process per bank, submit
  its original bytes, call bank(48000, 512), and verify no decoded bytes
  yet. Prepare scores in catalog order in the same instance. Store the
  initial WASM size after each song() and read only valid frames of the
  two output planes (offsets 0 and 1024 floats). Render until a short
  block, draining predict(96000) between full blocks. Scan every sample
  for non-finite values, overs, stereo energy, first signal, RMS and peak.
  Check that the last score event plus the required 250 ms silent drain
  fits the result within one 64-frame quantum. Compare frame and admitted
  layer totals with Firefox. Hit/miss ratios may differ because the
  browser yields between prediction slices and requests songs in a
  different order. A faster-than-real-time render cannot certify the
  worklet or qualify as a matrix entry.
- See [paging and process methodology](budget.md), [matched recordings](fidelity.md),
  [failure injection](browser.md) and [layout](layout.md) for the other
  checks. Injected stalls are deliberately excluded from the active
  playback acceptance sample, never subtracted from a browser row.
