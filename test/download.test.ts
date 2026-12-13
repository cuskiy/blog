import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { ReadableStream } from "node:stream/web";
import { it } from "node:test";

import { readSoundFont } from "../src/worker/download.ts";

const hash = createHash("sha256").update("abcd").digest("hex");
const file = { url: `/font.sf3?v=${hash}`, size: 4, hash };

it("reports progress from published bytes without depending on a Content-Length header", async () => {
  const response = new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(Buffer.from("a"));
        controller.enqueue(Buffer.from("bc"));
        controller.enqueue(Buffer.from("d"));
        controller.close();
      },
    }),
  );
  const values: number[] = [];
  const bytes = await readSoundFont(response, file, (percent) => values.push(percent));
  assert.deepEqual(values, [25, 75, 100]);
  assert.equal(Buffer.from(bytes).toString(), "abcd");
});

it("rejects partial, oversized and same-size stale banks before they can be cached", async () => {
  const ignore = (): void => undefined;
  await assert.rejects(readSoundFont(new Response("abcd", { status: 206 }), file, ignore), /206/);
  await assert.rejects(readSoundFont(new Response("abc"), file, ignore), /Incomplete/);
  await assert.rejects(readSoundFont(new Response("abcde"), file, ignore), /exceeds/);
  await assert.rejects(readSoundFont(new Response("dcba"), file, ignore), /mismatched/);
});
