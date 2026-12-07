# Pitfalls

Traps future agents and people should avoid. Newest first.

### 07/12/2026: Prettier ignores `.prettier.mjs`

- **Symptom**: `pnpm format` runs without the shared config or the organise-imports plugin.
- **Cause**: Prettier only auto-discovers names like `.prettierrc.mjs` or `prettier.config.mjs`.
- **How to avoid it**: Rename the file to `prettier.config.mjs`.
- **How to check**: `pnpm exec prettier --find-config-path package.json` (currently prints "Can not find configure file").

### 07/12/2026: `pnpm lint` cannot run

- **Symptom**: The `lint` script fails.
- **Cause**: ESLint is neither a dependency nor configured.
- **How to avoid it**: Treat `pnpm lint` as unavailable until ESLint and a config are added, or the script is removed.
- **How to check**: `ls node_modules/.bin/eslint`.

### 07/12/2026: `package.json` publishing fields point at missing or doubtful paths

- **Symptom**: The published package may be incomplete or have wrong metadata.
- **Cause**: `files` lists `templates` and `CHANGELOG.md`, which don't exist yet. `repository.directory` is `"forge"`, which looks copied from a monorepo layout.
- **How to avoid it**: Check these before the first publish.
- **How to check**: `pnpm pack` and inspect the tarball.

### 07/12/2026: pnpm `minimumReleaseAge` refuses very new versions

- **Symptom**: Installing a package version published less than 24 hours ago fails.
- **Cause**: `minimumReleaseAge` is 1440 minutes.
- **How to avoid it**: Use an older version, or list the package under `minimumReleaseAgeExclude` in `pnpm-workspace.yaml`.
- **How to check**: Read `pnpm-workspace.yaml`.

### 07/12/2026: `tsdown --dts` with TypeScript 7 is unverified

- **Symptom**: Possibly no `.d.mts` declarations on the first build.
- **Cause**: The installed `typescript` is TypeScript 7 (the native compiler).
- **How to avoid it**: Check `dist/` for `.d.mts` files after the first `pnpm build`, then update this entry.
- **How to check**: `ls dist/*.d.mts`.

## Template

### DD/MM/YYYY: Pitfall title

- **Symptom**:
- **Cause**:
- **How to avoid it**:
- **How to check**:
