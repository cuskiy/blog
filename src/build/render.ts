import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { searchIndexUrl } from "../lib/assets.ts";
import type { Assets } from "../lib/assets.ts";
import { perPage, routes } from "../lib/config.ts";
import { collectTags, loadMemos, loadPages, loadPosts, loadTracks, searchIndex } from "../lib/content/index.ts";
import { raw } from "../lib/html.ts";
import { assertDistinct, indexFile } from "../lib/ids.ts";
import { manifest } from "../lib/manifest.ts";
import { pageUrl, paginate } from "../lib/paginate.ts";
import { aboutPage } from "../pages/about.ts";
import { feed } from "../pages/feed.ts";
import { postsPage } from "../pages/index.ts";
import { linksPage } from "../pages/links.ts";
import { memoPage } from "../pages/memo.ts";
import { musicPage } from "../pages/music.ts";
import { notFoundPage } from "../pages/not-found.ts";
import { pagePage } from "../pages/page.ts";
import { postPage } from "../pages/post.ts";
import { searchPage } from "../pages/search.ts";
import { tagIndexPage, tagPage } from "../pages/tags.ts";

export async function render(
  root: string,
  assets: Assets,
  emit: (path: string, content: string) => Promise<void>,
): Promise<number> {
  const posts = await loadPosts(join(root, "content", "posts"));
  const memos = await loadMemos(join(root, "content", "memos"));
  const pages = await loadPages(join(root, "content", "pages"));
  const tags = collectTags(posts);

  const postPages = paginate(posts, perPage.posts);
  for (const [index, chunk] of postPages.entries()) {
    const position = { page: index + 1, total: postPages.length };
    await emit(indexFile(pageUrl(routes.home, position.page)), postsPage(chunk, position, assets, posts.length));
  }

  const memoPages = paginate(memos, perPage.memos);
  for (const [index, chunk] of memoPages.entries()) {
    const position = { page: index + 1, total: memoPages.length };
    await emit(indexFile(pageUrl(routes.memos, position.page)), memoPage(chunk, position, assets, memos.length));
  }

  await emit("feed.xml", feed(posts));
  await emit("manifest.webmanifest", JSON.stringify(manifest(assets), null, 2));
  await emit("404.html", notFoundPage(assets));
  const aboutArt = raw(await readFile(join(root, "src/assets/about/lineart.svg"), "utf8"));
  await emit(indexFile(routes.about), aboutPage(assets, aboutArt));
  await emit(indexFile(routes.links), linksPage(assets));
  await emit(indexFile(routes.tags), tagIndexPage(tags, assets));
  await emit(indexFile(routes.search), searchPage(assets));
  await emit(indexFile(routes.music), musicPage(await loadTracks(join(root, "static", "midi")), assets));
  await emit(searchIndexUrl, JSON.stringify(searchIndex(posts, memoPages)));

  // every address below was decided when the file was read; nothing here builds a path
  const entries = [
    ...pages.map((page) => ({ name: `${page.slug}.dj`, route: page.route, render: () => pagePage(page, assets) })),
    ...tags.map((tag) => ({ name: `tag ${tag.name}`, route: tag.route, render: () => tagPage(tag, assets) })),
    ...posts.map((post, index) => ({
      name: `${post.slug}.dj`,
      route: post.route,
      render: () => postPage({ post, older: posts[index + 1], newer: posts[index - 1] }, assets),
    })),
  ];

  assertDistinct(entries);

  for (const entry of entries) {
    await emit(entry.route.file, entry.render());
    console.log(`  ${entry.name} → ${entry.route.url}`);
  }

  return posts.length;
}
