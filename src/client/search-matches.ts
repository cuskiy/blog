import type { SearchEntry } from "../lib/search-data.ts";

interface Match {
  readonly start: number;
  readonly end: number;
}

export interface MatchedText {
  readonly text: string;
  readonly matches: readonly Match[];
}

export function matcher(query: string): (text: string) => MatchedText {
  // Match the original string so Unicode case folding cannot shift the highlight offsets.
  const literal = query.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const pattern = new RegExp(literal, "giu");
  return (text) => ({
    text,
    matches: Array.from(text.matchAll(pattern), (match) => ({
      start: match.index,
      end: match.index + match[0].length,
    })),
  });
}

export function matchEntry(entry: SearchEntry, match: (text: string) => MatchedText) {
  const title = match(entry.title);
  const text = match(entry.text);
  const tags = entry.tags.map((tag) => ({ url: tag.url, name: match(tag.name) }));
  return title.matches.length || text.matches.length || tags.some((tag) => tag.name.matches.length > 0)
    ? { entry, title, text, tags }
    : undefined;
}

export function excerpt({ text, matches }: MatchedText, context: number): MatchedText | undefined {
  const first = matches[0];
  if (first === undefined) {
    return undefined;
  }
  const isSurrogateTail = (offset: number): boolean => {
    const point = text.charCodeAt(offset);
    return point >= 0xdc00 && point <= 0xdfff;
  };
  const begin = Math.max(0, first.start - context);
  const limit = Math.min(text.length, first.end + context);
  const start = isSurrogateTail(begin) ? begin - 1 : begin;
  const end = isSurrogateTail(limit) ? limit + 1 : limit;
  const prefix = start > 0 ? "…" : "";
  const offset = start - prefix.length;
  return {
    text: `${prefix}${text.slice(start, end)}${end < text.length ? "…" : ""}`,
    matches: matches
      .filter((match) => match.end <= end)
      .map((match) => ({ start: match.start - offset, end: match.end - offset })),
  };
}
