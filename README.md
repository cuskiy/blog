```sh
nix develop
```

| Command                 | What it does                                       |
| ----------------------- | -------------------------------------------------- |
| `npm run build`         | Check code, then render into `dist/`               |
| `npm run serve`         | The same checks, then serve `dist/` on a port      |
| `npm run code`          | Check format, lint TS and CSS, and type-check      |
| `npm run fmt`           | Rewrite files with Prettier                        |
| `npm run fmt:check`     | Check formatting without rewriting files           |
| `npm run lint`          | ESLint with the strict typed presets               |
| `npm run lint:css`      | Stylelint over the stylesheet                      |
| `npm run typecheck`     | Check Node, DOM, and service worker separately     |
| `npm test`              | Run the test suite with `node --test`              |
| `npm run check`         | Code checks, tests, a build, then the output audit |
| `npm run verify:output` | Audit built pages, links, search index and scripts |

A standalone page at `content/pages/<slug>.dj` is published directly at
`/<slug>/`. The build fails if that address would overwrite a built-in page.

`src/build.ts` owns staging and publication. `src/build/assets.ts` bundles the
assets; `src/build/render.ts` emits pages and indexes from the same content and
pagination. The preview server serves the published directory only, after
building it successfully. GitHub Pages receives that same `dist/` directory.
If an interrupted build left only `dist.old/`, the next build can restore it.
Remove a stale `dist.lock` only after confirming no build is running.

The music entry unlocks audio in the click handler and loads the synth only
when needed. The synth's worklet comes from `spessasynth_lib`; the build copies
it to a content-addressed URL that the player loads during initialization.
The service worker is built separately and published at `/sw.js`.
MIDI and soundfont paths stay stable. The player adds a version query derived
from the published files, and the worker retires older media caches.

When refactoring, build the current checkout and compare the published output
before and after. Keep intentional behavior fixes separate from output-equivalent
changes, and run `npm run check` before publishing.
