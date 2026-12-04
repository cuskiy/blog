import assert from "node:assert/strict";
import { it } from "node:test";

import { excerpt, matchEntry, matcher } from "../src/client/search-matches.ts";
import { searchIndex } from "../src/lib/content/index.ts";
import { readSearchEntries } from "../src/lib/search-data.ts";
import type { SearchEntry } from "../src/lib/search-data.ts";

it("searches fields independently and treats punctuation as literal", () => {
  const entry = {
    kind: "post",
    title: "Summer",
    text: "Rain [live]",
    url: "/posts/a/",
    date: "2026-01-01",
    dateLabel: "二〇二六年一月一日",
    tags: [],
  } satisfies SearchEntry;
  assert.equal(matchEntry(entry, matcher("summer rain")), undefined);
  assert.ok(matchEntry(entry, matcher("[LIVE]")));
  assert.equal(matchEntry(entry, matcher("[miss]")), undefined);
  assert.deepEqual(readSearchEntries([entry]), [entry]);
  assert.throws(() => readSearchEntries([{ ...entry, url: "https://example.net/article/" }]), /invalid search index/u);
  assert.throws(() => readSearchEntries([{ ...entry, tags: [{ name: "CSS", url: null }] }]), /invalid search index/u);
});

it("highlights the original characters even with Unicode text and excerpt clipping", () => {
  const hit = matcher("x")("🙂İx🙂 suffix");
  const part = excerpt(hit, 2);
  assert.ok(part);
  assert.equal(part.text, "🙂İx🙂…");
  assert.deepEqual(
    part.matches.map(({ start, end }) => part.text.slice(start, end)),
    ["x"],
  );
});

it("links each memo result to the page that contains its anchor", () => {
  const first = { slug: "a", date: "2026-02-01", anchor: "m-a", html: "<p>A</p>" };
  const second = { slug: "b", date: "2026-01-01", anchor: "m-b", html: "<p>A &amp; B &lt;3</p>" };
  const entries = searchIndex([], [[first], [second]]);
  assert.equal(entries[1]?.text, "A & B <3");
  assert.deepEqual(
    entries.map(({ url }) => url),
    ["/memo/#m-a", "/memo/page/2/#m-b"],
  );
});
