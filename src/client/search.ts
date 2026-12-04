import { searchIndexUrl } from "../lib/assets.ts";
import { readSearchEntries } from "../lib/search-data.ts";
import type { SearchEntry } from "../lib/search-data.ts";
import { element } from "./dom.ts";
import { excerpt, matchEntry, matcher } from "./search-matches.ts";
import type { MatchedText } from "./search-matches.ts";

const contextChars = 60;

const form = element<HTMLFormElement>(".search-form");
const input = element<HTMLInputElement>("[data-search]");
const submit = element<HTMLButtonElement>(".search-submit");
const count = element<HTMLElement>("[data-search-count]");
const list = element<HTMLUListElement>("[data-search-results]");

let entries: readonly SearchEntry[] | "loading" | "failed" = "loading";

function markMatches(parent: HTMLElement, { text, matches }: MatchedText): void {
  let from = 0;
  for (const { start, end } of matches) {
    if (start > from) {
      parent.append(text.slice(from, start));
    }
    const mark = document.createElement("mark");
    mark.textContent = text.slice(start, end);
    parent.append(mark);
    from = end;
  }
  parent.append(text.slice(from));
}

function card({ entry, title, text, tags }: NonNullable<ReturnType<typeof matchEntry>>): HTMLLIElement {
  const isMemo = entry.kind === "memo";
  const item = document.createElement("li");
  item.className = isMemo ? "memo" : "post";
  const article = document.createElement("article");
  item.append(article);

  const link = document.createElement("a");
  link.href = entry.url;

  if (isMemo) {
    const date = document.createElement("p");
    date.className = "memo-date";
    markMatches(date, title);
    link.append(date);
  } else {
    const heading = document.createElement("h2");
    markMatches(heading, title);
    link.append(heading);
  }
  article.append(link);

  if (!isMemo) {
    const meta = document.createElement("p");
    meta.className = "post-meta";
    const time = document.createElement("time");
    time.dateTime = entry.date;
    time.textContent = entry.dateLabel;
    meta.append(time);
    for (const tag of tags) {
      const anchor = document.createElement("a");
      anchor.href = tag.url;
      markMatches(anchor, tag.name);
      meta.append(anchor);
    }
    article.append(meta);
  }

  const snippet = excerpt(text, contextChars);
  if (snippet !== undefined) {
    const paragraph = document.createElement("p");
    paragraph.className = "post-excerpt";
    markMatches(paragraph, snippet);
    article.append(paragraph);
  }

  return item;
}

function filter(query: string): void {
  if (entries === "failed") {
    count.textContent = "搜索索引未能加载";
    return;
  }
  const needle = query.trim();
  if (needle === "") {
    list.replaceChildren();
    count.textContent = "";
    return;
  }
  if (entries === "loading") {
    count.textContent = "正在加载搜索索引…";
    return;
  }
  const match = matcher(needle);
  const hits: HTMLLIElement[] = [];
  for (const entry of entries) {
    const hit = matchEntry(entry, match);
    if (hit !== undefined) {
      hits.push(card(hit));
    }
  }
  list.replaceChildren(...hits);
  count.textContent = `找到 ${hits.length} 条结果`;
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  filter(input.value);
});
input.placeholder = "标题、标签或正文";
input.disabled = false;
submit.disabled = false;

void fetch(searchIndexUrl)
  .then(async (response) => {
    if (!response.ok) {
      throw new Error(`search index returned HTTP ${response.status}`);
    }
    entries = readSearchEntries(await response.json());
    filter(input.value);
  })
  .catch((error: unknown) => {
    console.error(error);
    entries = "failed";
    filter(input.value);
  });
