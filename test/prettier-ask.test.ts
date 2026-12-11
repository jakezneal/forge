import { multiselect } from '@jakezneal/cli-kit';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { askPlugins } from '../src/tools/prettier/ask';

vi.mock('@jakezneal/cli-kit', () => ({
    multiselect: vi.fn(),
}));

afterEach(() => {
    vi.resetAllMocks();
});

const packagejson = 'prettier-plugin-packagejson';
const sortImports = '@ianvs/prettier-plugin-sort-imports';
const tailwind = 'prettier-plugin-tailwindcss';
const withoutTerminal =
    'Forge needs a terminal to confirm changes. Pass --yes to apply them without asking.';

describe('askPlugins (AC1, AC6, AC10)', () => {
    test('asks one multi-select with both plugins ticked', async () => {
        vi.mocked(multiselect).mockResolvedValue([packagejson]);

        await askPlugins([
            { name: packagejson, installed: false },
            { name: sortImports, installed: false },
        ]);

        expect(multiselect).toHaveBeenCalledTimes(1);
        expect(multiselect).toHaveBeenCalledWith({
            message: 'Which Prettier plugins should Forge add?',
            options: [
                {
                    value: packagejson,
                    label: packagejson,
                    hint: 'sorts package.json keys',
                },
                {
                    value: sortImports,
                    label: sortImports,
                    hint: 'sorts imports, keeps unused ones',
                },
            ],
            initialValues: [packagejson, sortImports],
            required: false,
            withoutTerminal,
        });
    });

    test('says when a plugin is already installed', async () => {
        vi.mocked(multiselect).mockResolvedValue([]);

        await askPlugins([
            { name: packagejson, installed: true },
            { name: sortImports, installed: true },
        ]);

        expect(multiselect).toHaveBeenCalledWith(
            expect.objectContaining({
                options: [
                    {
                        value: packagejson,
                        label: packagejson,
                        hint: 'sorts package.json keys, already installed',
                    },
                    {
                        value: sortImports,
                        label: sortImports,
                        hint: 'sorts imports, keeps unused ones, already installed',
                    },
                ],
            }),
        );
    });

    test('asks with the Tailwind plugin ticked and last (AC4)', async () => {
        vi.mocked(multiselect).mockResolvedValue([]);

        await askPlugins([
            { name: packagejson, installed: false },
            { name: sortImports, installed: false },
            { name: tailwind, installed: false },
        ]);

        expect(multiselect).toHaveBeenCalledWith(
            expect.objectContaining({
                options: [
                    {
                        value: packagejson,
                        label: packagejson,
                        hint: 'sorts package.json keys',
                    },
                    {
                        value: sortImports,
                        label: sortImports,
                        hint: 'sorts imports, keeps unused ones',
                    },
                    {
                        value: tailwind,
                        label: tailwind,
                        hint: 'sorts Tailwind CSS classes',
                    },
                ],
                initialValues: [packagejson, sortImports, tailwind],
            }),
        );
    });

    test('says when the Tailwind plugin is already installed (AC4)', async () => {
        vi.mocked(multiselect).mockResolvedValue([]);

        await askPlugins([{ name: tailwind, installed: true }]);

        expect(multiselect).toHaveBeenCalledWith(
            expect.objectContaining({
                options: [
                    {
                        value: tailwind,
                        label: tailwind,
                        hint: 'sorts Tailwind CSS classes, already installed',
                    },
                ],
                initialValues: [tailwind],
            }),
        );
    });

    test('offers only the plugins given', async () => {
        vi.mocked(multiselect).mockResolvedValue([sortImports]);

        await askPlugins([{ name: sortImports, installed: false }]);

        expect(multiselect).toHaveBeenCalledWith(
            expect.objectContaining({
                options: [
                    {
                        value: sortImports,
                        label: sortImports,
                        hint: 'sorts imports, keeps unused ones',
                    },
                ],
                initialValues: [sortImports],
            }),
        );
    });

    test('returns the answer', async () => {
        vi.mocked(multiselect).mockResolvedValue([sortImports]);

        await expect(
            askPlugins([
                { name: packagejson, installed: false },
                { name: sortImports, installed: false },
            ]),
        ).resolves.toEqual([sortImports]);
    });

    test('passes on a cancelled prompt', async () => {
        const cancelled = Object.assign(new Error('Cancelled'), {
            name: 'PROMPT_CANCELLED',
        });

        vi.mocked(multiselect).mockRejectedValue(cancelled);

        await expect(
            askPlugins([{ name: packagejson, installed: false }]),
        ).rejects.toBe(cancelled);
    });
});
