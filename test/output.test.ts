import assert from "node:assert/strict";
import { it } from "node:test";

import { moduleSpecifiers, publishedReference } from "../scripts/published-references.ts";

it("resolves local links against their actual served location", () => {
  const page = new URL("https://blog.example/memo/page/2/");
  assert.deepEqual(publishedReference("#%E9%94%9A", page), {
    file: "memo/page/2/index.html",
    fragment: "锚",
  });
  assert.deepEqual(publishedReference("../../?q=1#memo", page), {
    file: "memo/index.html",
    fragment: "memo",
  });
  assert.equal(publishedReference("https://elsewhere.example/", page), undefined);
  assert.throws(() => publishedReference("#bad%", page), URIError);
});

it("extracts script imports and re-exports without mistaking strings or comments for them", () => {
  const script = `import './start.js';export{foo}from"./lib.js";import(\`./audio.js\`);/* import('./mock.js') */`;
  assert.deepEqual(moduleSpecifiers("app.js", script), ["./start.js", "./lib.js", "./audio.js"]);
});
