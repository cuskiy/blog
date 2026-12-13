import type { PlaybackStats } from "../../player/web/index.ts";
import { catalog, isSoundFont, resolveFont } from "../lib/assets.ts";
import type { Bank, SoundFont } from "../lib/assets.ts";
import { element } from "./dom.ts";
import { marquee } from "./marquee.ts";
import { createPlayback } from "./session.ts";

const room = element<HTMLElement>(".music-room");
const tracks = [...document.querySelectorAll<HTMLButtonElement>("[data-track]")];

const songTitle = element<HTMLElement>("[data-song-title]");
const songArtist = element<HTMLElement>("[data-song-artist]");
const songState = element<HTMLElement>("[data-song-state]");
const back = element<HTMLButtonElement>("[data-previous]");
const play = element<HTMLButtonElement>("[data-play]");
const forward = element<HTMLButtonElement>("[data-next]");
const seek = element<HTMLInputElement>("#seek");
const seekRail = element<HTMLElement>(".seek-rail");
const elapsed = element<HTMLElement>("[data-elapsed]");
const duration = element<HTMLElement>("[data-duration]");
const volume = element<HTMLInputElement>("#volume");

let stopScrolling: (() => void) | undefined;

function titleLine(button: HTMLButtonElement): HTMLElement {
  const line = button.querySelector<HTMLElement>(".music-title-line");
  if (line === null) throw new Error("track button is missing its title");
  return line;
}

function watchTitle(button: HTMLButtonElement): () => void {
  const box = button.querySelector<HTMLElement>(".music-title");
  const line = titleLine(button);
  if (box === null) {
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

const retry = "失败，点击重试";
const storageNote = element<HTMLElement>("[data-storage-note]");
const progress = document.createElement("progress");
progress.max = 100;
progress.setAttribute("aria-label", "音源下载进度");

function status(button: HTMLButtonElement): HTMLElement {
  const label = button.querySelector<HTMLElement>(".music-status");
  if (label === null) throw new Error("missing track status");
  return label;
}

function warn(message: string): void {
  storageNote.hidden = false;
  storageNote.textContent = message;
}

const preference = "blog-music-soundfont";
type Choice = SoundFont | "auto";
const fonts = [...room.querySelectorAll<HTMLButtonElement>("[data-sound-font]")];
const automatic = room.querySelector<HTMLElement>("[data-effective-font]");

function isChoice(value: string | null | undefined): value is Choice {
  return isSoundFont(value) || (value === "auto" && automatic !== null);
}

function savedFont(): Choice {
  try {
    const value = localStorage.getItem(preference);
    if (isChoice(value)) return value;
  } catch (error) {
    // The default still works if browser settings prevent remembering a choice.
    console.error(error);
    warn("无法读取音源偏好，本次使用默认音源。");
  }
  return catalog.defaultId;
}

let selected = savedFont();
let loaded = false;

function markSelected(font: SoundFont | undefined): void {
  if (automatic !== null) {
    automatic.textContent = "";
    if (selected === "auto" && font !== undefined) {
      const banks: readonly Bank[] = catalog.banks;
      const bank = banks.find(({ id }) => id === font);
      if (!bank) throw new Error(`unknown SoundFont: ${font}`);
      automatic.textContent = `本曲音源：${bank.shortLabel ?? bank.label}`;
    }
  }
  for (const button of fonts) {
    button.setAttribute("aria-pressed", String(button.dataset.soundFont === selected));
  }
}

function remember(font: Choice): void {
  try {
    localStorage.setItem(preference, font);
  } catch (error) {
    // Selection on this page does not depend on persistent storage.
    console.error(error);
    warn("浏览器未能记住本次音源选择。");
  }
}

let current: HTMLButtonElement | undefined;
let wantsPlay = false;
let pending: AbortController | undefined;
let preview = false;
let rendering: string | undefined;
let jump: { seconds: number } | undefined;

function time(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}

function showPosition(): void {
  const seconds = seek.valueAsNumber;
  const total = Number(seek.max);
  seekRail.dataset.level = total ? `${(100 * seconds) / total}%` : "0%";
  elapsed.textContent = time(seconds);
  seek.setAttribute("aria-valuetext", `${time(seconds)} / ${duration.textContent}`);
}

function resetPosition(): void {
  jump = undefined;
  rendering = undefined;
  preview = false;
  seek.disabled = true;
  seek.max = "0";
  seek.value = "0";
  seekRail.dataset.buffer = "0%";
  duration.textContent = "–:–";
  showPosition();
}

function updatePosition(stats: PlaybackStats): void {
  if (!stats.durationFrames || !current) return;
  const total = stats.durationFrames / stats.sampleRate;
  const rendered = Math.min(total, stats.renderedFrames / stats.sampleRate);
  const seconds = Math.min(total, stats.playedFrames / stats.sampleRate);
  seekRail.dataset.buffer = `${(100 * rendered) / total}%`;
  if (playback.state === "preparing") {
    rendering = rendered < total ? `正在渲染 ${Math.floor((100 * rendered) / total)}%` : "正在渲染尾音…";
    if (songState.textContent !== rendering) songState.textContent = rendering;
  } else {
    rendering = undefined;
  }
  if (preview) return;
  seek.max = String(total);
  duration.textContent = time(total);
  seek.valueAsNumber = jump?.seconds ?? seconds;
  showPosition();
}

function fontButton(): HTMLButtonElement {
  return element<HTMLButtonElement>(`[data-sound-font="${selected}"]`);
}

function position(): number {
  return current === undefined ? 0 : tracks.indexOf(current);
}

function render(): void {
  stopScrolling?.();
  const state = playback.state;
  seek.disabled = !loaded || !Number(seek.max) || state === "preparing";
  const preparing = pending !== undefined && seek.disabled;
  const active = loaded && !preparing && wantsPlay && state !== "interrupted";
  const playing = active && state === "playing";
  const index = position();
  const track = tracks[index];
  back.disabled = index <= 0;
  forward.disabled = index + 1 >= tracks.length;
  play.disabled = !track;
  play.setAttribute("aria-label", active ? "暂停" : "播放");
  // Preserve keyboard focus while the output acknowledges play or pause.
  play.ariaBusy = preparing && current ? "true" : null;
  play.ariaDisabled = play.ariaBusy;
  if (track) {
    songTitle.textContent = titleLine(track).textContent;
    const artist = track.querySelector(".music-artist");
    if (!artist) throw new Error("track button is missing its artist label");
    songArtist.textContent = artist.textContent;
  }
  if (current === undefined) songState.textContent = track ? "待播放" : "";
  else if (preparing) songState.textContent = rendering ?? "准备中…";
  else if (!loaded) songState.textContent = status(current).textContent || "待播放";
  else if (jump) songState.textContent = "正在定位…";
  else if (active && pending && !playing) songState.textContent = "正在启动…";
  else if (state === "interrupted") songState.textContent = "音频中断，点击播放继续";
  else if (playing) songState.textContent = "正在播放";
  else songState.textContent = state === "ended" ? "已播完" : "已暂停";
  room.toggleAttribute("data-playing", playing);
  room.toggleAttribute("data-active", active);
  stopScrolling = playing && current !== undefined ? watchTitle(current) : undefined;
}

function failed(error: unknown): void {
  console.error(error);
  loaded = false;
  resetPosition();
  if (error instanceof Error && "code" in error && error.code === "length") {
    status(fontButton()).textContent = "";
    if (current) status(current).textContent = "整曲音频超过 256 MiB，请换一首";
    return;
  }
  const message = navigator.onLine ? retry : "请联网重试";
  status(fontButton()).textContent = message;
  if (current !== undefined) status(current).textContent = message;
}

function following(track: HTMLButtonElement): HTMLButtonElement | undefined {
  const mode = element<HTMLButtonElement>('[data-mode][aria-pressed="true"]').dataset.mode;
  if (mode === "stop") return undefined;
  if (mode === "repeat") return track;
  if (mode === "next") return tracks[tracks.indexOf(track) + 1];
  throw new Error("unknown playback mode");
}

const playback = createPlayback(
  (error) => {
    // A pending selection handles its own rejection. A late end event
    // from the previous song must not cancel the new request.
    if (pending !== undefined) return;
    if (error !== undefined) {
      failed(error);
    } else if (current && wantsPlay && loaded) {
      const next = following(current);
      if (next) {
        void select(selected, next, true);
        return;
      }
      wantsPlay = false;
    }
    render();
  },
  (percent, saved) => {
    if (saved === false) warn("音源未能保存，刷新或离线后可能无法播放。请检查浏览器存储空间。");
    const button = fontButton();
    if (percent === undefined) {
      progress.remove();
      status(button).textContent = "准备中…";
    } else {
      progress.value = percent;
      if (progress.parentElement !== button) button.append(progress);
      status(button).textContent = `${percent}%`;
    }
  },
  () => volume.valueAsNumber / Number(volume.max),
  updatePosition,
  render,
);

function clear(button: HTMLButtonElement): void {
  button.removeAttribute("aria-busy");
  status(button).textContent = "";
}

async function select(choice: Choice, track?: HTMLButtonElement, playing = wantsPlay): Promise<void> {
  if (track === undefined && choice === selected && (loaded || pending !== undefined)) return;
  const previous = resolveFont(selected, current?.dataset.recommendedFont);
  const font = resolveFont(choice, (track ?? current)?.dataset.recommendedFont);
  const changed = choice !== selected;
  if (previous !== font || changed) {
    clear(fontButton());
    if (previous !== font) {
      progress.remove();
      loaded = false;
    }
    selected = choice;
    markSelected(font);
    if (progress.isConnected) {
      const button = fontButton();
      button.append(progress);
      status(button).textContent = `${progress.value}%`;
    }
    // A change of policy alone need not interrupt an identical bank.
    if (track === undefined && loaded && pending === undefined) {
      remember(choice);
      return;
    }
  }
  pending?.abort();
  if (!loaded || (track && current !== track)) resetPosition();
  if (font === undefined) {
    // Automatic without a track has nothing to fetch or persist yet.
    pending = undefined;
    playback.close();
    render();
    return;
  }

  // A bank change keeps only the song and the listener's play/pause intent.
  if (current !== undefined) clear(current);
  if (track !== undefined) {
    wantsPlay = playing;
    current?.removeAttribute("aria-current");
    current = track;
    current.setAttribute("aria-current", "true");
  }
  const request = new AbortController();
  pending = request;
  render();

  const button = fontButton();
  if (!loaded) {
    button.setAttribute("aria-busy", "true");
    if (progress.parentElement !== button) status(button).textContent = "准备中…";
  }
  if (current !== undefined && wantsPlay) {
    current.setAttribute("aria-busy", "true");
    status(current).textContent = "准备播放";
  }

  try {
    await playback.select(font, current?.dataset.track, wantsPlay, request.signal);
    if (request.signal.aborted) return;
    if (!loaded || changed) remember(choice);
    loaded = true;
    status(button).textContent = "";
    if (current !== undefined) status(current).textContent = "";
  } catch (error) {
    if (request.signal.aborted) return;
    failed(error);
  }
  pending = undefined;
  progress.remove();
  button.removeAttribute("aria-busy");
  current?.removeAttribute("aria-busy");
  render();
}

const rail = element<HTMLElement>(".volume-rail");
const volumeLabel = element<HTMLElement>("[data-volume-label]");
function adjustVolume(): void {
  const label = `${volume.value}%`;
  rail.dataset.level = label;
  volumeLabel.textContent = label;
  volume.setAttribute("aria-valuetext", label);
  void playback.adjustVolume().catch((error: unknown) => {
    console.error(error);
    warn("音量调整失败，请重试。");
  });
}
seek.addEventListener("input", () => {
  preview = true;
  showPosition();
});
seek.addEventListener("change", () => {
  preview = false;
  const request = { seconds: seek.valueAsNumber };
  jump = request;
  render();
  void playback.seek(request.seconds).then(
    () => {
      if (jump !== request) return;
      jump = undefined;
      render();
    },
    (error: unknown) => {
      if (jump !== request) return;
      playback.close();
      failed(error);
      render();
    },
  );
});
seek.addEventListener("pointercancel", () => {
  preview = false;
});
volume.addEventListener("input", adjustVolume);
adjustVolume();
volume.disabled = false;

const modes = room.querySelectorAll<HTMLButtonElement>("[data-mode]");
for (const button of modes) {
  button.addEventListener("click", () => {
    for (const option of modes) option.setAttribute("aria-pressed", String(option === button));
  });
  button.disabled = false;
}

markSelected(undefined);
for (const button of fonts) {
  const { soundFont } = button.dataset;
  if (!isChoice(soundFont)) throw new Error("unknown soundfont button");
  button.addEventListener("click", () => {
    void select(soundFont);
  });
  button.disabled = false;
}

function activate(track: HTMLButtonElement | undefined): void {
  if (track === undefined) return;
  const playing = track !== current || !loaded || !wantsPlay || playback.state === "interrupted";
  void select(selected, track, playing);
}

back.addEventListener("click", () => {
  activate(tracks[position() - 1]);
});
play.addEventListener("click", () => {
  if (play.ariaDisabled !== "true") activate(current ?? tracks[0]);
});
forward.addEventListener("click", () => {
  activate(tracks[position() + 1]);
});
for (const track of tracks) {
  if (!track.dataset.track || !isSoundFont(track.dataset.recommendedFont))
    throw new Error("track button is missing its file or recommended SoundFont");
  track.addEventListener("click", () => {
    activate(track);
  });
  track.disabled = false;
}

window.addEventListener("pagehide", () => {
  pending?.abort();
  pending = undefined;
  playback.close();
  resetPosition();
  wantsPlay = false;
  loaded = false;
  progress.remove();
  clear(fontButton());
  if (current) clear(current);
  render();
});

// Buttons become interactive only once their handlers are installed.
render();
room.setAttribute("data-ready", "");

if ("serviceWorker" in navigator) {
  void navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).catch((error: unknown) => {
    // Online playback does not depend on background offline preparation.
    console.error(error);
  });
}
