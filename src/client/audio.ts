import { Sequencer, WorkletSynthesizer } from "spessasynth_lib";

import { midiBaseUrl, soundFontUrl } from "../lib/assets.ts";
import { dataCache, mediaQuery } from "./cache.ts";

// a switch is heard as a stop and a start, so the two tracks never run into each other
const gap = 220;

// replaced at build time with the hashed URL of the worklet
declare const __PROCESSOR_URL__: string;

export interface PlaybackState {
  readonly file: string | undefined;
  readonly playing: boolean;
}

async function loadFont(): Promise<ArrayBuffer> {
  const url = soundFontUrl + mediaQuery;
  try {
    const hit = await caches.match(url, { cacheName: dataCache });
    if (hit?.status === 200) {
      return await hit.arrayBuffer();
    }
  } catch {
    // Cache access is optional; playback can still load from the network.
  }

  const response = await fetch(url);
  if (response.status !== 200) {
    throw new Error(`soundfont returned HTTP ${response.status}`);
  }
  const bytes = await response.arrayBuffer();
  try {
    // Cache only the complete download, without teeing the large response stream.
    await (await caches.open(dataCache)).put(url, new Response(bytes));
  } catch {
    // Cache writes do not affect the font bytes already available to the player.
  }
  return bytes;
}

export type PlayTrack = (file: string) => Promise<void>;

export async function createPlayer(audio: AudioContext, onState: (state: PlaybackState) => void): Promise<PlayTrack> {
  await audio.audioWorklet.addModule(__PROCESSOR_URL__);
  const engine = new WorkletSynthesizer(audio);
  await engine.soundBankManager.addSoundBank(await loadFont(), "main");
  await engine.isReady;
  engine.connect(audio.destination);

  const sequencer = new Sequencer(engine);
  let current: string | undefined;
  const emit = (playing: boolean): void => {
    onState({ file: current, playing });
  };
  sequencer.eventHandler.addEvent("songEnded", "music-end", () => {
    emit(false);
  });

  return async (file) => {
    if (file === current) {
      if (!sequencer.paused) {
        sequencer.pause();
        emit(false);
        return;
      }
      // A track that ran to its end replays from the start rather than from silence.
      if (sequencer.isFinished) {
        sequencer.currentTime = 0;
      }
    } else {
      // Pause the previous track before loading another so they do not overlap.
      if (current !== undefined) {
        sequencer.pause();
        emit(false);
      }
      const response = await fetch(`${midiBaseUrl}${encodeURIComponent(file)}${mediaQuery}`);
      if (!response.ok) {
        throw new Error(`${file}: the track could not be fetched`);
      }
      sequencer.loadNewSongList([{ binary: await response.arrayBuffer(), fileName: file }]);
      current = file;
      emit(false);
      await new Promise((resolve) => setTimeout(resolve, gap));
    }

    sequencer.play();
    emit(true);
  };
}
