import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ForgeError } from '../../src/errors';
import type { Installer } from '../../src/project/install';
import type { InstallCommand } from '../../src/project/package-manager';

export interface FakeInstaller {
    install: Installer;
    calls: { command: InstallCommand; cwd: string }[];
}

/**
 * Splits `name@range` at the last `@` after the first character, so scoped
 * names keep their `@`. A spec without a range gets `^3.0.0`.
 */
export const splitSpec = (spec: string): [string, string] => {
    const at = spec.lastIndexOf('@');

    return at > 0 ? [spec.slice(0, at), spec.slice(at + 1)] : [spec, '^3.0.0'];
};

/** Records calls and, like a real package manager, adds the packages to devDependencies. */
export const fakeInstaller = (): FakeInstaller => {
    const calls: FakeInstaller['calls'] = [];

    return {
        calls,
        install: async (command, cwd) => {
            calls.push({ command, cwd });

            const path = join(cwd, 'package.json');
            const text = readFileSync(path, 'utf-8');
            const manifest = JSON.parse(text.replace(/^\uFEFF/, '')) as {
                devDependencies?: Record<string, string>;
            };
            const packages = command.args.filter((arg) => !arg.startsWith('-'));

            manifest.devDependencies = {
                ...manifest.devDependencies,
                ...Object.fromEntries(packages.slice(1).map(splitSpec)),
            };
            writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
        },
    };
};

export const failingInstaller: Installer = async () => {
    throw new ForgeError(
        'Install failed. Run it yourself, then re-run Forge: pnpm add',
    );
};
