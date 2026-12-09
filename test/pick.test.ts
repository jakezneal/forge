import {
    multiselect,
    PROMPT_CANCELLED,
    PROMPT_NEEDS_TERMINAL,
} from '@jakezneal/cli-kit';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { PICK_WITHOUT_TERMINAL, pickTools } from '../src/commands/pick';
import type { Tool, ToolStatus } from '../src/tools/types';

vi.mock('@jakezneal/cli-kit', () => ({
    PROMPT_CANCELLED: 'PROMPT_CANCELLED',
    PROMPT_NEEDS_TERMINAL: 'PROMPT_NEEDS_TERMINAL',
    multiselect: vi.fn(),
}));

afterEach(() => {
    vi.resetAllMocks();
});

const cwd = '/project';

const fakeTool = (
    name: string,
    status: () => Promise<ToolStatus>,
): Tool & { run: ReturnType<typeof vi.fn> } => ({
    name,
    label: name.toUpperCase(),
    description: `${name} description`,
    status: vi.fn(status),
    run: vi.fn(async () => []),
});

const promptError = (name: string): Error => {
    const error = new Error(name);

    error.name = name;

    return error;
};

describe('pickTools (AC1, AC2, AC3)', () => {
    test('asks one multi-select with each tool, its hint and its tick', async () => {
        const tools = [
            fakeTool('alpha', async () => ({ ticked: true })),
            fakeTool('beta', async () => ({
                ticked: false,
                note: 'already set up',
            })),
            fakeTool('gamma', async () => ({
                ticked: false,
                note: 'no React or Vue found',
            })),
            fakeTool('delta', async () => ({ ticked: true })),
        ];

        vi.mocked(multiselect).mockResolvedValue([]);

        await pickTools(cwd, tools);

        expect(multiselect).toHaveBeenCalledTimes(1);
        expect(multiselect).toHaveBeenCalledWith({
            message: 'Which tools should Forge set up?',
            options: [
                {
                    value: 'alpha',
                    label: 'alpha',
                    hint: 'alpha description',
                },
                {
                    value: 'beta',
                    label: 'beta',
                    hint: 'beta description, already set up',
                },
                {
                    value: 'gamma',
                    label: 'gamma',
                    hint: 'gamma description, no React or Vue found',
                },
                {
                    value: 'delta',
                    label: 'delta',
                    hint: 'delta description',
                },
            ],
            initialValues: ['alpha', 'delta'],
            required: false,
            withoutTerminal: PICK_WITHOUT_TERMINAL,
        });

        for (const tool of tools) {
            expect(tool.status).toHaveBeenCalledWith(cwd);
        }
    });

    test('the no-terminal text names the tools and --yes (AC8)', () => {
        expect(PICK_WITHOUT_TERMINAL).toBe(
            'Forge needs a terminal to pick tools. Name the tools and pass --yes instead, for example: forge add prettier oxlint --yes',
        );
    });
});

describe('pickTools when a status check fails (AC4)', () => {
    test('a status that rejects leaves the tool ticked with a plain hint', async () => {
        const tools = [
            fakeTool('alpha', async () => {
                throw new Error('Prettier 2 is not supported');
            }),
            fakeTool('beta', async () => ({
                ticked: false,
                note: 'already set up',
            })),
        ];

        vi.mocked(multiselect).mockResolvedValue([]);

        await pickTools(cwd, tools);

        expect(multiselect).toHaveBeenCalledWith(
            expect.objectContaining({
                options: [
                    {
                        value: 'alpha',
                        label: 'alpha',
                        hint: 'alpha description',
                    },
                    {
                        value: 'beta',
                        label: 'beta',
                        hint: 'beta description, already set up',
                    },
                ],
                initialValues: ['alpha'],
            }),
        );
    });

    test('a status that throws synchronously leaves the tool ticked', async () => {
        const tool = fakeTool('alpha', async () => ({ ticked: false }));

        tool.status = () => {
            throw new Error('boom');
        };
        vi.mocked(multiselect).mockResolvedValue([]);

        await pickTools(cwd, [tool]);

        expect(multiselect).toHaveBeenCalledWith(
            expect.objectContaining({ initialValues: ['alpha'] }),
        );
    });
});

describe('pickTools answers (AC5, AC6)', () => {
    const tools = (): Tool[] => [
        fakeTool('alpha', async () => ({ ticked: true })),
        fakeTool('beta', async () => ({ ticked: true })),
        fakeTool('gamma', async () => ({ ticked: true })),
    ];

    test('returns the ticked tools in registry order', async () => {
        const available = tools();

        vi.mocked(multiselect).mockResolvedValue(['gamma', 'alpha']);

        await expect(pickTools(cwd, available)).resolves.toEqual([
            available[0],
            available[2],
        ]);
    });

    test('ignores unknown and repeated values', async () => {
        const available = tools();

        vi.mocked(multiselect).mockResolvedValue([
            'beta',
            'nope',
            'beta',
            'constructor',
        ]);

        await expect(pickTools(cwd, available)).resolves.toEqual([
            available[1],
        ]);
    });

    test('an empty answer returns no tools', async () => {
        vi.mocked(multiselect).mockResolvedValue([]);

        await expect(pickTools(cwd, tools())).resolves.toEqual([]);
    });

    test('never runs a tool', async () => {
        const available = [
            fakeTool('alpha', async () => ({ ticked: true })),
            fakeTool('beta', async () => ({ ticked: false })),
        ];

        vi.mocked(multiselect).mockResolvedValue(['alpha', 'beta']);

        await pickTools(cwd, available);

        for (const tool of available) {
            expect(tool.run).not.toHaveBeenCalled();
        }
    });
});

describe('pickTools prompt errors (AC7, AC8)', () => {
    test.each([PROMPT_CANCELLED, PROMPT_NEEDS_TERMINAL])(
        'passes on %s',
        async (name) => {
            vi.mocked(multiselect).mockRejectedValue(promptError(name));

            await expect(
                pickTools(cwd, [
                    fakeTool('alpha', async () => ({ ticked: true })),
                ]),
            ).rejects.toMatchObject({ name });
        },
    );
});
