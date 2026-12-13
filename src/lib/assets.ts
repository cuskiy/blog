export interface Icon {
  readonly src: string;
  readonly sizes: string;
  readonly type: string;
}

// Written by the build, read by the search page and never served from the offline cache.
export const searchIndexUrl = "/assets/search.json";

export interface MediaFile {
  readonly url: string;
  readonly size: number;
  readonly hash: string;
}

export interface Bank {
  readonly id: string;
  readonly file: string;
  readonly label: string;
  readonly shortLabel?: string;
  readonly note?: string;
  readonly attribution: string;
}

export interface Catalog {
  readonly banks: readonly Bank[];
  readonly defaultId: string;
}

// Preserve the literal bank IDs so playlist references are checked by TypeScript.
export const catalog = {
  defaultId: "musescore",
  banks: [
    {
      id: "musescore",
      file: "MuseScore_General.sf3",
      label: "MuseScore General",
      shortLabel: "MuseScore",
      note: "保留原曲配器，呈现弦乐、吉他和鼓等音色。",
      attribution: "MuseScore_General.txt",
    },
    {
      id: "salamander",
      file: "SalamanderGrandPiano.sf3",
      label: "Salamander Grand Piano",
      shortLabel: "Salamander",
      note: "Yamaha C5 演奏所有声部，包括鼓。",
      attribution: "SalamanderGrandPiano.txt",
    },
  ],
} as const satisfies Catalog;
export type SoundFont = (typeof catalog.banks)[number]["id"];
export const musicBoost = 9;

export function isSoundFont(value: string | null | undefined): value is SoundFont {
  return typeof value === "string" && catalog.banks.some((bank) => bank.id === value);
}

export function resolveFont(choice: SoundFont | "auto", recommendation?: string): SoundFont | undefined {
  if (choice !== "auto") return choice;
  if (recommendation === undefined) return undefined;
  if (!isSoundFont(recommendation)) throw new Error("Invalid recommended SoundFont");
  return recommendation;
}

export const soundFontCredits = "/assets/soundfont/credits.txt";
export const midiBaseUrl = "/assets/midi/";

// Everything a page needs to point at. The urls are decided at build time, so no template
// ever builds a path of its own.
export interface Assets {
  readonly css: string;
  readonly scripts: Readonly<Record<"music" | "search" | "oneko" | "about", string>>;
  readonly favicon: string;
  readonly icons: readonly Icon[];
  readonly art: string;
  readonly player: string;
  // the site's own avatar: a blogroll address, so it keeps the name it is published under
  readonly siteAvatar: string;
  readonly avatars: Readonly<Record<string, string>>;
}
