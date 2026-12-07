import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Manifest } from './package-json';

export const PackageManager = {
    npm: 'npm',
    pnpm: 'pnpm',
    yarn: 'yarn',
    bun: 'bun',
} as const;

export type PackageManagerType =
    (typeof PackageManager)[keyof typeof PackageManager];

export interface InstallCommand {
    command: string;
    args: string[];
}

const lockfiles = [
    ['pnpm-lock.yaml', PackageManager.pnpm],
    ['yarn.lock', PackageManager.yarn],
    ['bun.lock', PackageManager.bun],
    ['bun.lockb', PackageManager.bun],
    ['package-lock.json', PackageManager.npm],
] as const satisfies readonly (readonly [string, PackageManagerType])[];

const isPackageManager = (value: string): value is PackageManagerType =>
    Object.values<string>(PackageManager).includes(value);

export const detectPackageManager = (
    cwd: string,
    manifest: Manifest,
): PackageManagerType => {
    if (typeof manifest.packageManager === 'string') {
        const [name = ''] = manifest.packageManager.split('@');

        if (isPackageManager(name)) {
            return name;
        }
    }

    return (
        lockfiles.find(([file]) => existsSync(join(cwd, file)))?.[1] ??
        PackageManager.npm
    );
};

export const isWorkspaceRoot = (cwd: string): boolean =>
    existsSync(join(cwd, 'pnpm-workspace.yaml'));

export const installCommand = (
    packageManager: PackageManagerType,
    packages: string[],
    { workspaceRoot }: { workspaceRoot: boolean },
): InstallCommand => {
    switch (packageManager) {
        case PackageManager.npm:
            return {
                command: 'npm',
                args: ['install', '--save-dev', ...packages],
            };
        case PackageManager.pnpm:
            return {
                command: 'pnpm',
                args: [
                    'add',
                    '--save-dev',
                    ...(workspaceRoot ? ['--workspace-root'] : []),
                    ...packages,
                ],
            };
        case PackageManager.yarn:
            return { command: 'yarn', args: ['add', '--dev', ...packages] };
        case PackageManager.bun:
            return { command: 'bun', args: ['add', '--dev', ...packages] };
    }
};
