// SoundFonts outlive player and playlist updates. Only a change to the bank
// itself should require downloading it again.
export const fontCache = "blog-soundfonts";

export type FontMessage =
  | { type: "progress"; percent: number }
  | { type: "preparing" }
  | { type: "ready"; bytes: ArrayBuffer; saved: boolean }
  | { type: "error"; message: string };
