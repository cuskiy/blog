import type { PlaybackState, PlayTrack } from "./audio.ts";

async function resume(audio: AudioContext): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      audio.resume(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error("the browser did not allow audio to start"));
        }, 3000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

interface Session {
  readonly audio: AudioContext;
  readonly player: Promise<PlayTrack>;
}

export function createPlayback(onState: (state: PlaybackState) => void): PlayTrack {
  let session: Session | undefined;
  let queued = Promise.resolve();

  function openSession(): Session {
    const audio = new AudioContext();
    // Resume while still in the trusted click handler, before the lazy synth import.
    const player = resume(audio)
      .then(() => import("./audio.ts"))
      .then(({ createPlayer }) => createPlayer(audio, onState))
      .catch((error: unknown) => {
        session = undefined;
        void audio.close().catch((closeError: unknown) => {
          console.error(closeError);
        });
        throw error;
      });
    return { audio, player };
  }

  return async (file) => {
    let ready: Promise<PlayTrack>;
    if (session === undefined) {
      session = openSession();
      ready = session.player;
    } else {
      const { audio, player } = session;
      ready = audio.state === "running" ? player : Promise.all([player, resume(audio)]).then(([play]) => play);
    }

    const next = Promise.all([queued, ready]).then(([, play]) => play(file));
    // Even a resume failure must not let a later click overtake an earlier track change.
    queued = Promise.allSettled([queued, next]).then(() => undefined);
    await next;
  };
}
