import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { prime } from '@jakezneal/primer';
import { afterEach, describe, expect, test } from 'vitest';
import { ForgeError } from '../src/errors';
import { renderPrimer } from '../src/tools/primer/render';
import type { PrimerSettings } from '../src/tools/primer/settings';
import { cleanupProjects, tempDir } from './helpers/project';

afterEach(cleanupProjects);

const settings: PrimerSettings = {
    name: 'demo-lib',
    description: 'a tiny maths library',
    techStack: ['TypeScript', 'Vitest'],
    projectEssentials: ['Keep the public API small.'],
    extraStopRules: ['Change the public API.'],
    baselineCommands: ['pnpm run typecheck', 'pnpm run test'],
    dodCommands: ['pnpm run build'],
};

describe('renderPrimer (AC20)', () => {
    test('matches what prime() writes into an empty folder, byte for byte', async () => {
        const empty = tempDir();

        await prime({ cwd: empty, context: { ...settings, skills: [] } });

        await expect(renderPrimer(settings)).resolves.toEqual({
            agentsMd: readFileSync(join(empty, 'AGENTS.md'), 'utf-8'),
            claudeMd: readFileSync(join(empty, 'CLAUDE.md'), 'utf-8'),
        });
    });

    test('renders the AC4 line', async () => {
        const { agentsMd, claudeMd } = await renderPrimer({
            ...settings,
            projectEssentials: [],
            extraStopRules: [],
            baselineCommands: ['pnpm run test'],
        });

        expect(agentsMd.split('\n')).toContain(
            'demo-lib is a tiny maths library: TypeScript, Vitest. These rules apply to every change, by people and AI agents alike. `README.md` has the details.',
        );
        expect(claudeMd).toBe('@AGENTS.md\n');
    });

    test('removes its temp folder after a render', async () => {
        const root = tempDir('forge-root-');

        await renderPrimer(settings, root);

        expect(readdirSync(root)).toEqual([]);
    });

    test("turns Primer's context error into a ForgeError and still cleans up", async () => {
        const root = tempDir('forge-root-');

        await expect(
            renderPrimer({ ...settings, techStack: [] }, root),
        ).rejects.toThrow(
            new ForgeError(
                'Primer couldn\'t use the context: techStack is empty: pass --stack or set "techStack" in the context',
            ),
        );
        expect(readdirSync(root)).toEqual([]);
    });

    test('joins several problems with semicolons', async () => {
        await expect(
            renderPrimer({
                ...settings,
                description: 'two\nlines',
                name: '',
            }),
        ).rejects.toThrow(
            new ForgeError(
                'Primer couldn\'t use the context: "name" must not be empty; "description" must be a single line',
            ),
        );
    });
});
