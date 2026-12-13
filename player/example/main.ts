import { createPlayer } from "../web/index.js";

async function bytes(path: string, signal: AbortSignal): Promise<ArrayBuffer> {
  const response = await fetch(path, { signal });
  if (response.status !== 200) throw new Error(`${path}: expected a complete file, got HTTP ${response.status}`);
  return response.arrayBuffer();
}

function mount(button: HTMLButtonElement, status: HTMLOutputElement): void {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  function report(error: unknown): void {
    if (signal.aborted) return;
    button.textContent = "Retry";
    status.value = error instanceof Error ? error.message : "Playback failed";
  }
  const player = createPlayer({
    onError: report,
    onProgress({ renderedFrames, durationFrames }) {
      if (signal.aborted || player.state !== "preparing" || !durationFrames) return;
      const percent = Math.floor((100 * renderedFrames) / durationFrames);
      status.value = percent < 100 ? `Rendering ${percent}%` : "Rendering release…";
    },
    onState(state) {
      if (signal.aborted) return;
      if (state === "playing") button.textContent = "Pause";
      else if (state === "paused" || state === "interrupted") button.textContent = "Resume";
      else if (state === "ended") button.textContent = "Replay";
      else return;
      status.value = state;
    },
  });
  async function toggle(): Promise<void> {
    button.disabled = true;
    try {
      const state = player.state;
      if (state === "playing") await player.pause();
      else if (state === "paused" || state === "ended" || state === "interrupted") await player.play();
      else {
        status.value = "Loading music…";
        await player.activate();
        const [soundFont, midi] = await Promise.all([bytes("./instrument.sf3", signal), bytes("./song.mid", signal)]);
        await player.play({ soundFont, midi });
      }
    } catch (error) {
      report(error);
    } finally {
      if (!signal.aborted) button.disabled = false;
    }
  }
  button.addEventListener(
    "click",
    () => {
      void toggle();
    },
    { signal },
  );
  button.textContent = "Play";
  button.disabled = false;
  status.value = "Ready";
  window.addEventListener(
    "pagehide",
    () => {
      lifetime.abort();
      button.disabled = true;
      void player.dispose().catch(console.error);
    },
    { once: true },
  );
}

const button = document.querySelector("button");
const status = document.querySelector("output");
if (!button || !status) throw new Error("Expected a playback button and status output");
mount(button, status);
window.addEventListener("pageshow", (event) => {
  if (event.persisted) mount(button, status);
});
