---
'@jakezneal/forge': minor
---

Replace `forge add eslint` with `forge add oxlint`, which installs oxlint and `@jakezneal/oxlint-config`, writes `oxlint.config.ts` (or `.mts`) and adds `lint` / `lint:fix` scripts. It works with TypeScript 7 and leaves an existing ESLint setup alone. `forge add eslint` and the `addEslint` library function are removed.
