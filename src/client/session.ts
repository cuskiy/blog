import { createPlayer } from "../../player/web/index.ts";
import type { MidiPlayer, PlaybackStats } from "../../player/web/index.ts";
import { musicBoost } from "../lib/assets.ts";
import type { SoundFont } from "../lib/assets.ts";
import { loadFont } from "./load-font.ts";
import type { ReportLoad } from "./load-font.ts";

declare const __MIDI_URLS__: Record<string, string>;

interface Session {
  readonly font: SoundFont;
  readonly player: MidiPlayer;
  readonly lifetime: AbortController;
  readonly ready: Promise<void>;
  song?: { file: string; ready: Promise<void> };
}

async function score(file: string, signal: AbortSignal): Promise<ArrayBuffer> {
  const url = __MIDI_URLS__[file];
  if (!url) throw new Error(`Unknown track: ${file}`);
  const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]) });
  if (response.status !== 200) throw new Error(`${file}: the track could not be fetched`);
  return response.arrayBuffer();
}

// Only transport commands can supersede one another without replacing media.
// A cancelled fetch or bank preparation must still reach the selection handler.
async function transport(command: Promise<void>): Promise<void> {
  try {
    await command;
  } catch (error) {
    if (!(error instanceof DOMException && error.name === "AbortError")) throw error;
  }
}

export function createPlayback(
  onStop: (error?: Error) => void,
  report: ReportLoad,
  volume: () => number,
  progress: (stats: PlaybackStats) => void,
  changed: () => void,
) {
  let session: Session | undefined;

  async function adjustVolume(): Promise<void> {
    await session?.player.setVolume(volume());
  }

  function close(): void {
    const old = session;
    if (!old) return;
    session = undefined;
    old.lifetime.abort();
    void old.player.dispose().catch((error: unknown) => {
      console.error(error);
    });
  }

  function create(): MidiPlayer {
    const player = createPlayer({
      boost: musicBoost,
      onProgress(stats) {
        if (session?.player === player && session.song) progress(stats);
      },
      onState(state) {
        if (session?.player !== player || state !== player.state) return;
        if (state === "ended") onStop();
        else changed();
      },
      onError(error) {
        if (session?.player !== player) return;
        close();
        onStop(error);
      },
    });
    return player;
  }

  function open(font: SoundFont): Session {
    const lifetime = new AbortController();
    const { signal } = lifetime;
    const player = session?.player ?? create();
    session?.lifetime.abort();
    // Clear synchronously before storage lookup. Keep only the output;
    // the host, not the player, selects the latest song after the download.
    const clear = player.clearSoundFont({ forgetMidi: true });
    const ready = Promise.all([clear, player.activate()]).then(async () => {
      signal.throwIfAborted();
      const bytes = await loadFont(font, signal, report);
      signal.throwIfAborted();
      await player.setSoundFont(bytes);
      signal.throwIfAborted();
      await adjustVolume();
    });
    return { font, lifetime, player, ready };
  }

  async function select(
    font: SoundFont,
    file: string | undefined,
    playing: boolean,
    request: AbortSignal,
  ): Promise<void> {
    if (session?.font !== font) session = open(font);
    const active = session;
    const { player } = active;
    try {
      await active.ready;
      request.throwIfAborted();
      if (file === undefined) return;
      if (active.song?.file !== file) {
        // Stop even a partial render before fetching a replacement MIDI.
        delete active.song;
        player.clearMidi();
        const midi = await score(file, request);
        request.throwIfAborted();
        active.song = { file, ready: player.setMidi(midi) };
      }
      await active.song.ready;
      request.throwIfAborted();
      progress(player.stats());
      await transport(playing ? player.play() : player.pause());
    } catch (error) {
      if (!request.aborted && session === active) {
        // A rejected score does not invalidate the bank or its sample cache.
        if (player.state === "bank-ready") delete active.song;
        else close();
      }
      throw error;
    }
  }
  return {
    select,
    adjustVolume,
    close,
    get state() {
      return session?.player.state;
    },
    async seek(seconds: number) {
      if (!session?.song) throw new Error("No track to seek");
      await transport(session.player.seek(seconds));
    },
  };
}
