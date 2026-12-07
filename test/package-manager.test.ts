import { afterEach, describe, expect, test } from 'vitest';
import {
    detectPackageManager,
    installCommand,
    isWorkspaceRoot,
} from '../src/project/package-manager';
import { cleanupProjects, createProject } from './helpers/project';

afterEach(cleanupProjects);

describe('detectPackageManager', () => {
    test.each([
        ['npm@10.0.0', 'npm'],
        ['pnpm@10.0.0+sha512.abcdef', 'pnpm'],
        ['yarn@4.1.0', 'yarn'],
        ['bun@1.2.0', 'bun'],
    ])('reads packageManager %s', (packageManager, expected) => {
        const cwd = createProject({ lockfile: 'yarn.lock' });

        expect(detectPackageManager(cwd, { packageManager })).toBe(expected);
    });

    test('packageManager wins over a lockfile', () => {
        const cwd = createProject({ lockfile: 'yarn.lock' });

        expect(detectPackageManager(cwd, { packageManager: 'bun@1.0.0' })).toBe(
            'bun',
        );
    });

    test.each([
        ['pnpm-lock.yaml', 'pnpm'],
        ['yarn.lock', 'yarn'],
        ['bun.lock', 'bun'],
        ['bun.lockb', 'bun'],
        ['package-lock.json', 'npm'],
    ])('reads the %s lockfile', (lockfile, expected) => {
        const cwd = createProject({ lockfile });

        expect(detectPackageManager(cwd, {})).toBe(expected);
    });

    test('an unknown packageManager falls back to lockfiles', () => {
        const cwd = createProject({ lockfile: 'yarn.lock' });

        expect(detectPackageManager(cwd, { packageManager: 'deno@2' })).toBe(
            'yarn',
        );
    });

    test('pnpm-lock.yaml wins over package-lock.json', () => {
        const cwd = createProject({
            lockfile: 'package-lock.json',
            files: { 'pnpm-lock.yaml': '' },
        });

        expect(detectPackageManager(cwd, {})).toBe('pnpm');
    });

    test('defaults to npm', () => {
        const cwd = createProject({ lockfile: false });

        expect(detectPackageManager(cwd, {})).toBe('npm');
    });
});

describe('installCommand', () => {
    const packages = ['prettier', '@jakezneal/prettier-config'];

    test.each([
        ['npm', 'npm', ['install', '--save-dev', ...packages]],
        ['pnpm', 'pnpm', ['add', '--save-dev', ...packages]],
        ['yarn', 'yarn', ['add', '--dev', ...packages]],
        ['bun', 'bun', ['add', '--dev', ...packages]],
    ] as const)('builds the %s command', (pm, command, args) => {
        expect(installCommand(pm, packages, { workspaceRoot: false })).toEqual({
            command,
            args,
        });
    });

    test('adds --workspace-root for pnpm at a workspace root', () => {
        expect(
            installCommand('pnpm', packages, { workspaceRoot: true }),
        ).toEqual({
            command: 'pnpm',
            args: ['add', '--save-dev', '--workspace-root', ...packages],
        });
    });

    test('ignores workspaceRoot for other package managers', () => {
        expect(
            installCommand('npm', packages, { workspaceRoot: true }),
        ).toEqual({
            command: 'npm',
            args: ['install', '--save-dev', ...packages],
        });
    });
});

describe('isWorkspaceRoot', () => {
    test('is true only with pnpm-workspace.yaml in the root', () => {
        expect(isWorkspaceRoot(createProject())).toBe(false);
        expect(
            isWorkspaceRoot(
                createProject({ files: { 'pnpm-workspace.yaml': '' } }),
            ),
        ).toBe(true);
    });
});
