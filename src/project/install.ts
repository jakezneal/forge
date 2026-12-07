import { spawn } from 'node:child_process';
import { ForgeError } from '../errors';
import type { InstallCommand } from './package-manager';

export type Installer = (command: InstallCommand, cwd: string) => Promise<void>;

export const formatCommand = ({ command, args }: InstallCommand): string =>
    [command, ...args].join(' ');

/**
 * Runs the package manager in `cwd`, showing its output. The arguments are
 * fixed package names, so the shell is used only where Windows needs it.
 */
export const runInstall: Installer = (command, cwd) =>
    new Promise((resolve, reject) => {
        const child = spawn(command.command, command.args, {
            cwd,
            stdio: 'inherit',
            shell: process.platform === 'win32',
        });

        child.on('error', (error) => {
            reject(
                'code' in error && error.code === 'ENOENT'
                    ? new ForgeError(
                          `Couldn't run ${command.command}. Is it installed?`,
                      )
                    : error,
            );
        });

        child.on('close', (code) => {
            if (code === 0) {
                resolve();
            } else {
                reject(
                    new ForgeError(
                        `Install failed. Run it yourself, then re-run Forge: ${formatCommand(command)}`,
                    ),
                );
            }
        });
    });
