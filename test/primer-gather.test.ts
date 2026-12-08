import { afterEach, describe, expect, test, vi } from 'vitest';
import { AgentError, type ClaudeRunner } from '../src/agent/claude';
import { fieldFor, FIELDS } from '../src/tools/primer/fields';
import {
    gatherContext,
    gatherPrompt,
    gatherSchema,
} from '../src/tools/primer/gather';
import type { PrimerDefaults } from '../src/tools/primer/settings';
import { demoSettings } from './helpers/primer';
import { cleanupProjects, createProject } from './helpers/project';

afterEach(cleanupProjects);

const defaults: PrimerDefaults = {
    ...demoSettings,
    dodCommands: [],
    ruleSets: ['typescript', 'changesets'],
    toolingConfig: ['tsconfig.json', '.changeset/config.json'],
};

const answer = {
    description: 'a tiny maths library for Vue apps',
    techStack: ['TypeScript', 'Vue', 'Vitest'],
    purpose: 'Maths helpers for Vue apps.',
    layout: ['`src/`: the helpers'],
    commands: ['`pnpm play`: runs the playground'],
    writingStyle: 'British English',
    projectEssentials: ['Export every helper from src/index.ts.'],
    extraStopRules: ['Change the public API.'],
    commits: ['Use Conventional Commits.'],
    baselineCommands: ['pnpm run typecheck', 'pnpm run test'],
    dodCommands: ['pnpm run build'],
    extraDoneChecks: ['The README documents every helper.'],
};

const AGENT_KEYS = [
    'description',
    'techStack',
    'purpose',
    'layout',
    'commands',
    'writingStyle',
    'projectEssentials',
    'extraStopRules',
    'commits',
    'baselineCommands',
    'dodCommands',
    'extraDoneChecks',
];

const agentFields = FIELDS.filter((field) => AGENT_KEYS.includes(field.key));

const runner = (value: unknown) =>
    vi.fn<ClaudeRunner>().mockResolvedValue(value);

describe('gatherSchema', () => {
    test('asks for exactly the 12 agent fields, from FIELDS (AC7)', () => {
        const schema = gatherSchema();

        expect(schema).toMatchObject({
            type: 'object',
            additionalProperties: false,
            required: AGENT_KEYS,
        });
        expect(Object.keys(schema.properties)).toEqual(AGENT_KEYS);
        expect(schema.properties.purpose).toEqual({
            type: 'string',
            maxLength: 200,
            description: fieldFor('purpose').agent,
        });
        expect(schema.properties.writingStyle).toEqual({
            type: 'string',
            maxLength: 200,
            description: fieldFor('writingStyle').agent,
        });
        expect(schema.properties.layout).toEqual({
            type: 'array',
            maxItems: 15,
            items: { type: 'string', maxLength: 200 },
            description: fieldFor('layout').agent,
        });
        expect(schema.properties.description).toEqual({
            type: 'string',
            maxLength: 200,
            description: FIELDS[1]?.agent,
        });
        expect(schema.properties.techStack).toEqual({
            type: 'array',
            maxItems: 15,
            items: { type: 'string', maxLength: 200 },
            description: FIELDS[2]?.agent,
        });
    });
});

describe('gatherPrompt', () => {
    test('has the fixed text and the detected values', () => {
        expect(gatherPrompt(defaults)).toBe(
            [
                'You are helping write AGENTS.md, the instructions AI coding agents follow in this repository. Use your read-only tools to look at the codebase (README, docs, manifests, config and source layout), then describe it.',
                '',
                'Forge detected:',
                '- Name: demo-lib',
                '- Tech stack: TypeScript, Vitest',
                '- Baseline commands: pnpm run test',
                '- Definition of Done commands: none',
                '- Rule sets: typescript, changesets',
                '- Tooling config: tsconfig.json, .changeset/config.json',
                '',
                'Rules:',
                "- Report only what the codebase shows. Don't invent rules or commands.",
                '- Never include secrets, credentials, tokens, personal data, or anything from .env files.',
                '- Every value is one line of plain text, 200 characters or fewer. Lists have at most 15 items.',
                "- Use an empty string or an empty list when the codebase doesn't show it.",
                '- Commands are exact shell commands run from the project root, without backticks.',
                '',
                'Fields:',
                ...agentFields.map((field) => `- ${field.key}: ${field.agent}`),
                '',
            ].join('\n'),
        );
    });

    test("doesn't include the detected description or project files", () => {
        const cwd = createProject({
            files: { 'README.md': 'README-ONLY-TEXT' },
        });

        const prompt = gatherPrompt(defaults);

        expect(
            gatherPrompt({ ...defaults, ruleSets: [], toolingConfig: [] }),
        ).toContain('- Rule sets: none\n- Tooling config: none\n');
        expect(prompt).not.toContain('a tiny maths library');
        expect(prompt).not.toContain('README-ONLY-TEXT');
        expect(cwd).not.toBe('');
    });
});

describe('gatherContext (AC12, AC14)', () => {
    test('runs read-only in the project and keeps the detected name, rule sets and tooling config', async () => {
        const cwd = createProject();
        const run = runner(answer);

        await expect(gatherContext(cwd, defaults, run)).resolves.toEqual({
            name: 'demo-lib',
            ...answer,
            ruleSets: ['typescript', 'changesets'],
            toolingConfig: ['tsconfig.json', '.changeset/config.json'],
        });
        expect(run).toHaveBeenCalledWith(
            {
                cwd,
                prompt: gatherPrompt(defaults),
                schema: gatherSchema(),
                tools: 'read',
                maxTurns: 40,
            },
            {},
        );
    });

    test('passes the runner options through', async () => {
        const run = runner(answer);

        await gatherContext('/project', defaults, run, {
            command: '/bin/claude',
        });

        expect(run).toHaveBeenCalledWith(expect.anything(), {
            command: '/bin/claude',
        });
    });

    test('normalises the answer', async () => {
        const run = runner({
            ...answer,
            description: '  a tiny\n maths library ',
            techStack: ['TypeScript', ''],
        });

        await expect(
            gatherContext('/project', defaults, run),
        ).resolves.toMatchObject({
            description: 'a tiny maths library',
            techStack: ['TypeScript'],
        });
    });

    test('leaves out an empty purpose or writing style (AC7)', async () => {
        const context = await gatherContext(
            '/project',
            defaults,
            runner({ ...answer, purpose: '', writingStyle: '  ' }),
        );

        expect(context).not.toHaveProperty('purpose');
        expect(context).not.toHaveProperty('writingStyle');
    });

    const rejects = async (value: unknown, reason: string) => {
        const error = await gatherContext(
            '/project',
            defaults,
            runner(value),
        ).catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(AgentError);
        expect(error).toMatchObject({ reason });
    };

    test('rejects an answer with a field the schema does not list', async () => {
        await rejects(
            { ...answer, name: 'other' },
            "its answer didn't fit (it had a field Forge didn't ask for)",
        );
        await rejects(
            { ...answer, ruleSets: ['go'] },
            "its answer didn't fit (it had a field Forge didn't ask for)",
        );
    });

    test('rejects a wrong type', async () => {
        await rejects(
            { ...answer, techStack: 'TypeScript' },
            "its answer didn't fit (Tech stack: Use a list of text)",
        );
    });

    test('rejects a missing field', async () => {
        const { dodCommands: _, ...rest } = answer;

        await rejects(
            rest,
            "its answer didn't fit (Definition of Done commands: Required)",
        );
    });

    test('rejects a bad item', async () => {
        await rejects(
            { ...answer, baselineCommands: ['`pnpm test`'] },
            "its answer didn't fit (Baseline commands: Leave out backticks)",
        );
        await rejects(
            { ...answer, description: 'x'.repeat(201) },
            "its answer didn't fit (What it is: Keep it to 200 characters or fewer)",
        );
        await rejects(
            { ...answer, layout: ['`src/`:\u202E the code'] },
            "its answer didn't fit (Layout: Use plain text, without control characters)",
        );
    });

    test('rejects an answer that is not an object', async () => {
        await rejects(['a'], "its output wasn't the JSON Forge expected");
    });

    test('passes on a runner failure', async () => {
        const run = vi
            .fn<ClaudeRunner>()
            .mockRejectedValue(new AgentError('it exited with code 3'));

        await expect(gatherContext('/project', defaults, run)).rejects.toThrow(
            new AgentError('it exited with code 3'),
        );
    });
});
