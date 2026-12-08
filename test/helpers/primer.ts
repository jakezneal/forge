import { cpSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { prime, type PrimerContext } from '@jakezneal/primer';
import type { PrimerSettings } from '../../src/tools/primer/settings';
import { tempDir } from './project';

/** The demo fixture's context: what Forge detects for run 4's demo library. */
export const demoSettings: PrimerSettings = {
    name: 'demo-lib',
    description: 'a tiny maths library',
    techStack: ['TypeScript', 'Vitest'],
    layout: [],
    commands: [],
    projectEssentials: [],
    extraStopRules: [],
    commits: [],
    baselineCommands: ['pnpm run test'],
    dodCommands: ['pnpm run build'],
    extraDoneChecks: [],
    ruleSets: ['typescript'],
    toolingConfig: [],
};

/**
 * Copies the fixture's files into a new temp folder and runs Primer's own
 * `prime()` there. The reference for every byte-equality check.
 */
export const primeInCopy = async (
    fixture: string,
    context: Partial<PrimerContext>,
): Promise<string> => {
    const copy = tempDir('forge-prime-');

    cpSync(fixture, copy, { recursive: true });
    await prime({ cwd: copy, context: { skills: [], ...context } });

    return copy;
};

/** What `prime()` writes as AGENTS.md in a copy of the fixture. */
export const primedAgents = async (
    fixture: string,
    settings: PrimerSettings,
): Promise<string> =>
    readFileSync(
        join(await primeInCopy(fixture, { ...settings }), 'AGENTS.md'),
        'utf-8',
    );

/** Every file under `root`, as POSIX relative paths, sorted, with their bytes. */
export const treeOf = (root: string): { path: string; bytes: Buffer }[] => {
    const files: { path: string; bytes: Buffer }[] = [];

    const walk = (relative: string[]): void => {
        for (const name of readdirSync(join(root, ...relative))) {
            const parts = [...relative, name];
            const path = join(root, ...parts);

            if (lstatSync(path).isDirectory()) {
                walk(parts);
            } else {
                files.push({
                    path: parts.join('/'),
                    bytes: readFileSync(path),
                });
            }
        }
    };

    walk([]);

    return files.sort((a, b) => (a.path < b.path ? -1 : 1));
};
