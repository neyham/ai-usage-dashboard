# AI Usage Dashboard

## Working on Encore

- The renderer lives in `src/`. Keep provider access, credentials, RSS parsing and reset discovery in Rust. The renderer receives display data only.
- Test one through seven tools, both views, local time zones, both languages, motion preferences and offline failures.
- Use `npm test` for the production renderer and `npm run test:rust` for the backend. Match the toolchains pinned in CI. Before tagging, run `node scripts/check-release-version.mjs vX.Y.Z` with the intended tag.

## Public screenshots

Use the synthetic Playwright fixtures or the isolated `--judge-demo` mode. Never capture a real session. After `npm run build`, run `npm run test:ui` with `UI_ARTIFACT_DIR` pointing outside the tracked tree.

| Fixture | Published file |
| --- | --- |
| focus-en.png | docs/assets/dashboard-en.png |
| focus.png | docs/assets/dashboard.png |
| overview.png | docs/assets/dashboard-overview.png |

Strip metadata and inspect each image. Keep test output, credentials, caches and local configuration out of Git. For screenshot-only requests, update the relevant images and any changed alt text without modifying the test suite.
