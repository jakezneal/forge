import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PrimerContextError, prime } from '@jakezneal/primer';
import { ForgeError } from '../../errors';
import { AGENTS_FILE, CLAUDE_FILE } from './detect';
import type { PrimerSettings } from './settings';

export interface PrimerFiles {
    agentsMd: string;
    claudeMd: string;
}

/**
 * Primer's `AGENTS.md` and `CLAUDE.md` for the settings. Primer writes them
 * into a new private temp folder, never the project, and the folder is
 * removed afterwards, even when Primer fails.
 */
export const renderPrimer = async (
    settings: PrimerSettings,
    tempRoot: string = tmpdir(),
): Promise<PrimerFiles> => {
    const temp = mkdtempSync(join(tempRoot, 'forge-primer-'));

    try {
        await prime({
            cwd: temp,
            context: { ...settings, skills: [] },
            force: false,
        });

        return {
            agentsMd: readFileSync(join(temp, AGENTS_FILE), 'utf-8'),
            claudeMd: readFileSync(join(temp, CLAUDE_FILE), 'utf-8'),
        };
    } catch (error) {
        if (error instanceof PrimerContextError) {
            throw new ForgeError(
                `Primer couldn't use the context: ${error.problems.join('; ')}`,
            );
        }

        throw error;
    } finally {
        rmSync(temp, { recursive: true, force: true });
    }
};
