import type { PlaybackState } from "./audio.ts";
import { element } from "./dom.ts";
import { marquee } from "./marquee.ts";
import { createPlayback } from "./playback.ts";

const room = element<HTMLElement>(".music-room");
const tracks = [...document.querySelectorAll<HTMLButtonElement>("[data-track]")];

let scrollingTrack: HTMLButtonElement | null = null;
let stopScrolling: (() => void) | undefined;

function watchTitle(button: HTMLButtonElement): () => void {
  const box = button.querySelector<HTMLElement>(".music-title");
  const line = button.querySelector<HTMLElement>(".music-title-line");
  if (box === null || line === null) {
    throw new Error("track button is missing its title");
  }

  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  // Measure the text itself, even when the resting line is clipped by the ellipsis.
  const text = document.createRange();
  text.selectNodeContents(line);
  let animation: Animation | undefined;
  let lastWidth = 0;
  let lastTextWidth = 0;

  const stop = (): void => {
    animation?.cancel();
    animation = undefined;
    line.removeAttribute("data-scrolling");
  };

  const update = (): void => {
    if (motion.matches) {
      stop();
      return;
    }

    const width = box.getBoundingClientRect().width;
    const textWidth = text.getBoundingClientRect().width;
    if (animation !== undefined && width === lastWidth && textWidth === lastTextWidth) {
      return;
    }

    const plan = marquee(width, textWidth);
    stop();
    if (plan !== undefined) {
      lastWidth = width;
      lastTextWidth = textWidth;
      line.setAttribute("data-scrolling", "");
      animation = line.animate(plan.frames, { duration: plan.duration, iterations: Infinity });
    }
  };

  const observer = new ResizeObserver(update);
  observer.observe(box);
  observer.observe(line);
  motion.addEventListener("change", update);
  update();

  return () => {
    observer.disconnect();
    motion.removeEventListener("change", update);
    stop();
  };
}

// Playback owns the active track; the title only moves while that track is playing.
function render({ file, playing }: PlaybackState): void {
  let next: HTMLButtonElement | null = null;
  for (const button of tracks) {
    const selected = button.dataset.track === file;
    if (selected) {
      button.setAttribute("aria-current", "true");
      if (playing) {
        next = button;
      }
    } else {
      button.removeAttribute("aria-current");
    }
  }
  room.toggleAttribute("data-playing", playing);

  if (scrollingTrack !== next) {
    stopScrolling?.();
    scrollingTrack = next;
    stopScrolling = next === null ? undefined : watchTitle(next);
  }
}

const play = createPlayback(render);

const pending = new WeakMap<HTMLButtonElement, number>();
let latest = 0;

for (const track of tracks) {
  track.addEventListener("click", () => {
    const file = track.dataset.track;
    if (file === undefined) {
      return;
    }

    // a new attempt supersedes any message left by a failed one
    for (const button of tracks) {
      button.removeAttribute("data-failed");
    }

    const attempt = ++latest;
    pending.set(track, attempt);
    track.setAttribute("aria-busy", "true");
    void play(file)
      .catch((error: unknown) => {
        // the row says it failed, right where the click happened; the next click tries again
        console.error(error);
        if (attempt === latest) {
          track.setAttribute("data-failed", "播放失败");
        }
      })
      .finally(() => {
        if (pending.get(track) === attempt) {
          pending.delete(track);
          track.removeAttribute("aria-busy");
        }
      });
  });
  track.disabled = false;
}

// Buttons become interactive only once their handlers are installed.
room.setAttribute("data-ready", "");

if ("serviceWorker" in navigator) {
  void navigator.serviceWorker.register("/sw.js").catch((error: unknown) => {
    // Offline caching is optional for playback. Report a failure without rejecting a click.
    console.error(error);
  });
}
