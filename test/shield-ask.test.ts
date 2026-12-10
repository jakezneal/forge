import { multiselect } from '@jakezneal/cli-kit';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { askGroups, askTools } from '../src/tools/shield/ask';

vi.mock('@jakezneal/cli-kit', () => ({
    multiselect: vi.fn(),
}));

afterEach(() => {
    vi.resetAllMocks();
});

const withoutTerminal =
    'Forge needs a terminal to ask which shield roles to install. Pass --yes to install the engineering roles.';

const groups = [
    {
        id: 'engineering',
        name: 'Engineering',
        roles: ['Architect', 'Developer', 'Reviewer', 'Tester'],
    },
    { id: 'design', name: 'Design', roles: ['Designer', 'UX Designer'] },
    { id: 'career', name: 'Career', roles: ['Job Scout'] },
];

describe('askGroups (AC3)', () => {
    test('asks one multi-select with engineering ticked', async () => {
        vi.mocked(multiselect).mockResolvedValue(['engineering']);

        await expect(askGroups(groups)).resolves.toEqual(['engineering']);

        expect(multiselect).toHaveBeenCalledTimes(1);
        expect(multiselect).toHaveBeenCalledWith({
            message: 'Which shield roles should Forge install?',
            options: [
                {
                    value: 'engineering',
                    label: 'engineering',
                    hint: 'Architect, Developer, Reviewer, Tester',
                },
                {
                    value: 'design',
                    label: 'design',
                    hint: 'Designer, UX Designer',
                },
                { value: 'career', label: 'career', hint: 'Job Scout' },
            ],
            initialValues: ['engineering'],
            required: true,
            withoutTerminal,
        });
    });

    test('returns the answer as given (the caller puts it in order)', async () => {
        vi.mocked(multiselect).mockResolvedValue(['career', 'engineering']);

        await expect(askGroups(groups)).resolves.toEqual([
            'career',
            'engineering',
        ]);
    });

    test('passes a prompt error through', async () => {
        const error = new Error('no terminal');

        error.name = 'PROMPT_NEEDS_TERMINAL';
        vi.mocked(multiselect).mockRejectedValue(error);

        await expect(askGroups(groups)).rejects.toBe(error);
    });
});

describe('askTools (AC3)', () => {
    test('asks one multi-select with the detected tools ticked', async () => {
        vi.mocked(multiselect).mockResolvedValue(['claude']);

        await expect(askTools(['claude', 'cursor'])).resolves.toEqual([
            'claude',
        ]);

        expect(multiselect).toHaveBeenCalledTimes(1);
        expect(multiselect).toHaveBeenCalledWith({
            message: 'Which agent tools should shield set up?',
            options: [
                { value: 'claude', label: 'claude', hint: 'Claude Code' },
                { value: 'codex', label: 'codex', hint: 'Codex' },
                { value: 'cursor', label: 'cursor', hint: 'Cursor' },
            ],
            initialValues: ['claude', 'cursor'],
            required: true,
            withoutTerminal,
        });
    });
});
