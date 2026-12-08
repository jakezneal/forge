---
'@jakezneal/forge': minor
---

`forge add prettier` now offers two Prettier plugins, both ticked to start and each optional: `prettier-plugin-packagejson`, which sorts `package.json` keys, and `@ianvs/prettier-plugin-sort-imports`, which sorts imports. With `--yes`, both are added. `prettier-plugin-organize-imports` is no longer added to TypeScript projects; a config that already lists an import sorter keeps it and isn't offered sort-imports. The next `prettier --write` may re-sort `package.json` keys and imports. In the library, `addPrettier` takes a `choosePlugins` option to pick the plugins (without it, every offered plugin is added), and its result has a new `plugins` field listing the plugins in the config or snippet.
