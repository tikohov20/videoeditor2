# Testing

Three layers, from fastest to most realistic:

| Layer | Location | Runner | What it covers |
| --- | --- | --- | --- |
| Core unit tests | `test/core/` | Vitest | Document commands, invariants (no overlaps, trim limits), keyframes and easing, timeline math, snapping, geometry, scene building, history, migrations |
| Storage & editor tests | `test/storage/`, `test/editor/` | Vitest + `fake-indexeddb` | Repository (save/list/duplicate/delete with media), `Editor` undo/redo, transactions, timeline actions, autosave |
| End-to-end | `e2e/` | Playwright (Chromium) | Real browser: projects, import (incl. errors), preview rendering, playback, split/undo/redo, canvas drag, keyframes, timeline drag, persistence across reload, export |

## Running

```bash
npm run test:run      # all Vitest tests once (≈1 s)
npm test              # watch mode
npm run coverage      # with V8 coverage report
npx playwright install chromium   # once
npm run e2e           # builds, serves on :4173 and runs the browser tests
E2E_BASE_URL=http://localhost:5173 npx playwright test   # against a running dev server
```

## Conventions

- Tests use Vitest globals (`describe`, `it`, `expect`). No imports needed.
- Build test projects with the helpers in `test/core/fixtures.ts` (`projectWith('video', [{ start: 0 }])`).
- Tests that use IndexedDB start with `// @vitest-environment node` and `import 'fake-indexeddb/auto'`
  (jsdom's `Blob` cannot be stored in IndexedDB), and use a unique database name per test.
- Core commands should be tested for: the happy path, the no-op case (same reference returned),
  invariants, and immutability.
- E2E tests select elements by `data-testid` or accessible role/text, never by CSS classes.
  Fixtures in `e2e/fixtures/` are tiny generated files (3 s 640×360 H.264 video, etc.).
- Every bug fix gets a test that fails without the fix.
