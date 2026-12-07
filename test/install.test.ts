import { afterEach, describe, expect, test } from 'vitest';
import { ForgeError } from '../src/errors';
import { formatCommand, runInstall } from '../src/project/install';
import { cleanupProjects, tempDir } from './helpers/project';

afterEach(cleanupProjects);

describe('runInstall', () => {
    test('resolves when the command exits 0', async () => {
        await expect(
            runInstall(
                { command: process.execPath, args: ['-e', 'process.exit(0)'] },
                tempDir(),
            ),
        ).resolves.toBeUndefined();
    });

    test('runs in the given directory', async () => {
        const cwd = tempDir();

        await expect(
            runInstall(
                {
                    command: process.execPath,
                    args: [
                        '-e',
                        `process.exit(process.cwd() === ${JSON.stringify(cwd)} ? 0 : 4)`,
                    ],
                },
                cwd,
            ),
        ).resolves.toBeUndefined();
    });

    test('rejects with the command to run when it exits non-zero', async () => {
        const command = {
            command: process.execPath,
            args: ['-e', 'process.exit(3)'],
        };
        const result = runInstall(command, tempDir());

        await expect(result).rejects.toThrow(ForgeError);
        await expect(result).rejects.toThrow(
            `Install failed. Run it yourself, then re-run Forge: ${formatCommand(command)}`,
        );
    });

    test('rejects when the command is missing', async () => {
        await expect(
            runInstall(
                { command: 'forge-missing-package-manager', args: ['add'] },
                tempDir(),
            ),
        ).rejects.toThrow(
            "Couldn't run forge-missing-package-manager. Is it installed?",
        );
    });
});

describe('formatCommand', () => {
    test('joins the command and its arguments', () => {
        expect(
            formatCommand({
                command: 'pnpm',
                args: ['add', '--save-dev', 'prettier'],
            }),
        ).toBe('pnpm add --save-dev prettier');
    });
});
