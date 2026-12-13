import { layout } from "../components/layout.ts";
import { catalog, soundFontCredits } from "../lib/assets.ts";
import type { Assets, Bank, Catalog } from "../lib/assets.ts";
import { routes } from "../lib/config.ts";
import type { Track } from "../lib/content/index.ts";
import { html } from "../lib/html.ts";

const icons = {
  chosen: "M5 12l4 4L19 6",
  note: "M9 17V6l11-3v11M9 9l11-3M9 17c0 4-7 5-7 1.5S9 14 9 17Zm11-3c0 4-7 5-7 1.5S20 11 20 14Z",
  previous: "M5 5v14M19 5 8 12l11 7Z",
  play: "M6 4l13 8-13 8Z",
  pause: "M7 5h3v14H7zM14 5h3v14h-3z",
  next: "M19 5v14M5 5l11 7-11 7Z",
  stop: "M6 6h12v12H6z",
  repeat: "M3 10V8a3 3 0 0 1 3-3h14l-3-3m0 6 3-3M21 14v2a3 3 0 0 1-3 3H4l3 3m0-6-3 3m6-8 2-1v5",
  sequence: "M3 6h12M3 12h8M3 18h8m5-7 5 4-5 4z",
  settings: "M3 7h4m4 0h10M3 17h10m4 0h4M7 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0m6 10a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
  volume: "M3 9h4l5-4v14l-5-4H3Zm13 0a5 5 0 0 1 0 6m3-9a9 9 0 0 1 0 12",
};

function icon(name: keyof typeof icons) {
  return html`<svg data-music-icon="${name}" viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[name]}"/></svg>`;
}

export function musicPage(tracks: readonly Track[], assets: Assets, selection: Catalog = catalog): string {
  const maxVolume = 100;
  const choices: readonly Pick<Bank, "id" | "label" | "note">[] = [
    ...(selection.banks.length > 1 ? [{ id: "auto", label: "自动", note: "按每首曲目的推荐选择音源。" }] : []),
    ...selection.banks,
  ];
  const options = choices.map(({ id, label, note }) => {
    return html`        <button type="button" data-sound-font="${id}" aria-pressed="${String(id === selection.defaultId)}" disabled>
          <span class="bank-name">${label}${icon("chosen")}</span>
          ${note && html`<span class="bank-note">${note}</span>`}
          <span class="music-status" role="status"></span>
        </button>`;
  });
  const labels = { stop: "播完即停", repeat: "单曲循环", next: "顺序播放" };
  const modes = (["stop", "repeat", "next"] as const).map((mode) => {
    return html`            <button type="button" data-mode="${mode}" aria-pressed="${String(mode === "stop")}" disabled>
              ${icon(mode === "next" ? "sequence" : mode)}${labels[mode]}
            </button>`;
  });
  const rows = tracks.map((track, index) => {
    if (!selection.banks.some((bank) => bank.id === track.soundFont)) {
      throw new Error(`${track.file}: unknown recommended SoundFont: ${track.soundFont}`);
    }
    return html`        <li>
          <button type="button" data-track="${track.file}" data-recommended-font="${track.soundFont}" disabled>
            <span class="track-index" aria-hidden="true">
              <span class="track-number">${String(index + 1).padStart(2, "0")}</span>
              <svg class="music-wave" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M2 6v4M10 2v12"/><path d="M6 3v10M14 5v6"/>
              </svg>
            </span>
            <span class="track-info">
              <span class="music-title"><span class="music-title-line">${track.title}</span></span>
              <span class="music-artist">${track.artist}</span>
            </span>
            <span class="music-status" role="status"></span>
          </button>
        </li>`;
  });

  return layout({
    assets,
    title: "音乐",
    path: routes.music,
    heading: "音乐",
    script: assets.scripts.music,
    body: html`  <div class="music-room">
    <div class="music-controls">
      <div class="music-player" role="group" aria-label="播放器">
        <div class="player-row">
          <div class="now-playing" role="status" aria-atomic="true">
            <div class="song-info">
              <div class="song-meta">
                ${icon("note")}<span data-song-state>播放器准备中…</span>
                ${selection.banks.length > 1 && html`<span data-effective-font></span>`}
              </div>
              <span data-song-title>${tracks[0]?.title ?? "暂无曲目"}</span>
              <span data-song-artist>${tracks[0]?.artist}</span>
            </div>
            <svg class="music-sketch" viewBox="0 0 132 76" aria-hidden="true">
              <path d="M9 63Q43 68 68 35C83 16 98 18 104 25C110 34 96 39 96 30C96 26 101 27 101 29"/>
              <path d="M31 61Q37 47 49 44Q45 54 31 61ZM43 56Q53 53 64 59Q54 63 43 56Z"/>
              <circle cx="69" cy="32" r="3"/>
              <path d="M67 29C53 16 65 11 69 24C73 6 85 16 72 29C91 17 91 33 74 33C91 39 80 50 71 36C76 54 61 52 67 36C52 47 48 33 64 32C48 28 55 18 67 29Z"/>
              <path d="M23 26q0 6-7 6t-2-6q3-2 9 0l3-16q1 5 7 8t1 8M107 49q-1 8-1 10q-1 5-6 4t-1-5q3-1 7 0M107 49l11-5-1 10q0 5-6 5t-1-5q3-1 7 0"/>
              <path d="M46 8q0 7 5 7-5 0-5 7 0-7-5-7 5 0 5-7ZM85 48q0 10 6 10-6 0-6 10 0-10-6-10 6 0 6-10ZM118 15q0 6 4 6-4 0-4 6 0-6-4-6 4 0 4-6Z"/>
            </svg>
          </div>
          <div class="transport">
            <button type="button" data-previous aria-label="上一首" disabled>${icon("previous")}</button>
            <button type="button" data-play aria-label="播放" disabled>${icon("play")}${icon("pause")}</button>
            <button type="button" data-next aria-label="下一首" disabled>${icon("next")}</button>
            <button type="button" popovertarget="music-settings" aria-label="播放设置">${icon("settings")}</button>
            <div class="timeline">
              <span data-elapsed>0:00</span>
              <span class="seek-rail" data-level="0%" data-buffer="0%">
                <input id="seek" aria-label="播放进度" type="range" min="0" max="0" value="0" step="any" autocomplete="off" disabled>
              </span>
              <span data-duration>–:–</span>
            </div>
          </div>
        </div>
        <div id="music-settings" popover role="group" aria-label="播放设置">
          <div class="music-modes" role="group" aria-label="播放模式">
${modes}
          </div>
          <div class="music-volume">
            <label for="volume">${icon("volume")}<span class="visually-hidden">音量</span></label>
            <span class="volume-rail" data-level="${maxVolume}%">
              <input id="volume" type="range" min="0" max="${maxVolume}" value="${maxVolume}" aria-valuetext="${maxVolume}%" autocomplete="off" disabled>
            </span>
            <span data-volume-label aria-hidden="true">${maxVolume}%</span>
          </div>
        </div>
      </div>
      <div class="music-banks" role="group" aria-label="音源">
${options}
      </div>
      <p class="noscript-note" data-storage-note role="status" hidden></p>
    </div>

    <section>
      <div class="playlist-head">
        <h2>播放列表</h2>
        <span>${tracks.length} 首</span>
      </div>
      <ol class="music-list" aria-label="曲目">
${rows}
      </ol>
    </section>

    <figure class="music-art">
      <img src="${assets.art}" alt="线稿插画，作者 たんたんめん" width="1280" height="1634" loading="lazy" decoding="async">
    </figure>

    <noscript>
      <p class="noscript-note">音乐播放需要 JavaScript，开启后刷新页面即可。</p>
    </noscript>

    <footer class="music-credits">
      <dl>
        <dt>画师</dt>
        <dd>たんたんめん</dd>
        <dt>播放器</dt>
        <dd><a href="${assets.player}/notices.txt">依赖与许可</a> · <a href="${assets.player}/source.tar.gz">播放器源码</a></dd>
        <dt>音源</dt>
        <dd><a href="${soundFontCredits}">${selection.banks.map((bank) => bank.label).join(" 与 ")}（署名与许可）</a></dd>
        <dt>来源</dt>
        <dd>MIDI 文件来自 <a href="https://www.midishow.com/" rel="noopener">midishow</a>，版权归原作者，仅供个人欣赏</dd>
      </dl>
    </footer>
  </div>`,
  });
}
