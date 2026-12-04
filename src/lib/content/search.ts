import { decodeHTML } from "entities";

import { routes } from "../config.ts";
import { formatDate } from "../date.ts";
import { route } from "../ids.ts";
import { pageUrl } from "../paginate.ts";
import type { SearchEntry } from "../search-data.ts";
import type { Memo, Post } from "./model.ts";

function plainText(html: string): string {
  return decodeHTML(html.replace(/<[^>]+>/gu, " "))
    .replace(/\s+/gu, " ")
    .trim();
}

export function searchIndex(posts: readonly Post[], memoPages: readonly (readonly Memo[])[]): SearchEntry[] {
  const postEntries: SearchEntry[] = posts.map((post) => ({
    kind: "post",
    title: post.title,
    url: post.route.url,
    date: post.date,
    dateLabel: formatDate(post.date),
    tags: post.tags.map((name) => ({ name, url: route(routes.tags, name).url })),
    text: plainText(post.html),
  }));

  const memoEntries: SearchEntry[] = memoPages.flatMap((memos, index) =>
    memos.map((memo) => {
      const dateLabel = formatDate(memo.date);
      return {
        kind: "memo",
        title: dateLabel,
        url: `${pageUrl(routes.memos, index + 1)}#${memo.anchor}`,
        date: memo.date,
        dateLabel,
        tags: [],
        text: plainText(memo.html),
      };
    }),
  );

  return [...postEntries, ...memoEntries].toSorted((a, b) => b.date.localeCompare(a.date));
}
