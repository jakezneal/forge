import { afterEach, describe, expect, test, vi } from 'vitest';
import { primerPrompts } from '../src/tools/primer/ask';
import type { PrimerSettings } from '../src/tools/primer/settings';
import { primerTool } from '../src/tools/primer/tool';
import { demoSettings } from './helpers/primer';
import { cleanupProjects, createProject } from './helpers/project';

vi.mock('../src/tools/primer/ask', () => ({ primerPrompts: vi.fn() }));

afterEach(() => {
    cleanupProjects();
    vi.resetAllMocks();
});

const vueHola = {
    name: 'demo-lib',
    description: 'a tiny maths library',
    scripts: { test: 'vitest run', build: 'tsdown' },
    devDependencies: {
        typescript: '^5.9.0',
        vitest: '^4.0.0',
        '@jakezneal/hola': '^1.11.0',
        vue: '^3.5.0',
    },
};

const holaSettings: PrimerSettings = {
    ...demoSettings,
    ruleSets: ['typescript', 'components', 'hola'],
};

const HINT = 'Suggested skills for this project';

/** Interactive prompts that answer with `holaSettings` and tick `chosen`. */
const prompts = (chosen: string[]) => {
    const chooseSkills = vi.fn(async () => chosen);

    vi.mocked(primerPrompts).mockReturnValue({
        chooseAgents: async () => 'keep',
        answer: async () => holaSettings,
        merge: async () => ({ action: 'keep' }),
        chooseSkills,
    });

    return chooseSkills;
};

describe('primerTool and the suggested-skills hint (R1)', () => {
    test.each([[[]], [['component-tests-and-stories']]])(
        'no hint after the skills chooser was asked (ticked %j)',
        async (chosen) => {
            const chooseSkills = prompts(chosen);
            const messages = await primerTool.run({
                cwd: createProject({ manifest: vueHola }),
                force: false,
                confirm: async () => true,
            });

            expect(chooseSkills).toHaveBeenCalledTimes(1);
            expect(messages).toContainEqual({
                level: 'success',
                text: 'Created AGENTS.md',
            });
            expect(
                messages.filter(({ text }) => text.startsWith(HINT)),
            ).toEqual([]);
        },
    );

    test('the hint with --yes (no chooser)', async () => {
        const messages = await primerTool.run({
            cwd: createProject({ manifest: vueHola }),
            force: false,
        });

        expect(primerPrompts).not.toHaveBeenCalled();
        expect(messages).toContainEqual({
            level: 'info',
            text: `${HINT}: component-tests-and-stories, make-component. Run forge add primer without --yes to add them to .claude/skills.`,
        });
    });
});
