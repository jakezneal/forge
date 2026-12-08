import { confirm, select, text } from '@jakezneal/cli-kit';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { askHola } from '../src/tools/hola/ask';
import type { HolaDefaults } from '../src/tools/hola/detect';

vi.mock('@jakezneal/cli-kit', () => ({
    select: vi.fn(),
    confirm: vi.fn(),
    text: vi.fn(),
}));

afterEach(() => {
    vi.resetAllMocks();
});

const withoutTerminal =
    'Forge needs a terminal to ask how to set up Hola. Pass --yes to use the detected settings.';

const vueDefaults: HolaDefaults = {
    framework: 'vue',
    detected: { react: false, vue: true },
    storybook: true,
    tests: true,
};

/** Records the order the prompts ran in, and feeds the given answers. */
const answers = ({
    framework = 'vue',
    storybook = false,
    tests = false,
    defaultPath,
    prefix,
}: {
    framework?: string;
    storybook?: boolean;
    tests?: boolean;
    defaultPath?: string;
    prefix?: string;
} = {}): string[] => {
    const order: string[] = [];
    const confirms = [storybook, tests];
    const texts = [defaultPath, prefix];

    vi.mocked(select).mockImplementation(async ({ message }) => {
        order.push(message);

        return framework;
    });
    vi.mocked(confirm).mockImplementation(async ({ message }) => {
        order.push(message);

        return confirms.shift() ?? false;
    });
    vi.mocked(text).mockImplementation(async ({ message }) => {
        order.push(message);

        return texts.shift();
    });

    return order;
};

describe('askHola (AC11)', () => {
    test('asks the five questions in order', async () => {
        const order = answers();

        await askHola(vueDefaults);

        expect(order).toEqual([
            'Which framework does this project use? (for Hola)',
            'Does this project use Storybook?',
            'Does this project have unit tests (Vitest)?',
            'Default component path (optional)',
            'Component name prefix (optional)',
        ]);
    });

    test('passes the options, hints and defaults', async () => {
        answers();

        await askHola(vueDefaults);

        expect(select).toHaveBeenCalledWith({
            message: 'Which framework does this project use? (for Hola)',
            options: [
                { value: 'react', label: 'React' },
                { value: 'vue', label: 'Vue', hint: 'detected' },
            ],
            initialValue: 'vue',
            withoutTerminal,
        });
        expect(confirm).toHaveBeenNthCalledWith(1, {
            message: 'Does this project use Storybook?',
            initialValue: true,
            withoutTerminal,
        });
        expect(confirm).toHaveBeenNthCalledWith(2, {
            message: 'Does this project have unit tests (Vitest)?',
            initialValue: true,
            withoutTerminal,
        });
        expect(text).toHaveBeenNthCalledWith(1, {
            message: 'Default component path (optional)',
            placeholder: 'e.g. src/components',
            validate: expect.any(Function),
            withoutTerminal,
        });
        expect(text).toHaveBeenNthCalledWith(2, {
            message: 'Component name prefix (optional)',
            placeholder: 'e.g. App',
            validate: expect.any(Function),
            withoutTerminal,
        });
    });

    test('marks both frameworks and picks neither when both are detected', async () => {
        answers();

        await askHola({
            detected: { react: true, vue: true },
            storybook: false,
            tests: false,
        });

        const [options] = vi.mocked(select).mock.calls[0] ?? [];

        expect(options).toEqual({
            message: 'Which framework does this project use? (for Hola)',
            options: [
                { value: 'react', label: 'React', hint: 'detected' },
                { value: 'vue', label: 'Vue', hint: 'detected' },
            ],
            withoutTerminal,
        });
        expect(options).not.toHaveProperty('initialValue');
        expect(confirm).toHaveBeenNthCalledWith(1, {
            message: 'Does this project use Storybook?',
            initialValue: false,
            withoutTerminal,
        });
    });

    test('has no hints or initial framework when nothing is detected', async () => {
        answers();

        await askHola({
            detected: { react: false, vue: false },
            storybook: false,
            tests: false,
        });

        expect(select).toHaveBeenCalledWith({
            message: 'Which framework does this project use? (for Hola)',
            options: [
                { value: 'react', label: 'React' },
                { value: 'vue', label: 'Vue' },
            ],
            withoutTerminal,
        });
    });

    test('returns the answers, cleaned', async () => {
        answers({
            framework: 'react',
            storybook: true,
            tests: true,
            defaultPath: ' ./src/components/ ',
            prefix: ' App ',
        });

        await expect(askHola(vueDefaults)).resolves.toEqual({
            framework: 'react',
            storybook: true,
            tests: true,
            defaultPath: 'src/components',
            prefix: 'App',
        });
    });

    test('gives undefined for blank text answers', async () => {
        answers({ defaultPath: undefined, prefix: '   ' });

        const settings = await askHola(vueDefaults);

        expect(settings).toEqual({
            framework: 'vue',
            storybook: false,
            tests: false,
        });
        expect(settings.defaultPath).toBeUndefined();
        expect(settings.prefix).toBeUndefined();
    });

    test('lets a cancelled question through', async () => {
        const cancelled = Object.assign(new Error(), {
            name: 'PROMPT_CANCELLED',
        });

        answers();
        vi.mocked(confirm).mockRejectedValueOnce(cancelled);

        await expect(askHola(vueDefaults)).rejects.toBe(cancelled);
        expect(text).not.toHaveBeenCalled();
    });
});

describe('validation while typing (AC13)', () => {
    const validators = async () => {
        answers();
        await askHola(vueDefaults);

        const [path, prefix] = vi
            .mocked(text)
            .mock.calls.map(([options]) => options.validate);

        if (typeof path !== 'function' || typeof prefix !== 'function') {
            throw new Error('Expected validate functions');
        }

        return { path, prefix };
    };

    test('checks the default path', async () => {
        const { path } = await validators();

        expect(path('src/components')).toBeUndefined();
        expect(path('')).toBeUndefined();
        expect(path(undefined)).toBeUndefined();
        expect(path('/abs')).toBe(
            'Use a path inside the project, like src/components',
        );
        expect(path("it's")).toBe(
            'Use plain characters, without quotes, backticks or backslashes',
        );
        expect(path(`src/${'a'.repeat(57)}`)).toBe(
            'Keep the path to 60 characters or fewer',
        );
    });

    test('checks the prefix', async () => {
        const { prefix } = await validators();

        expect(prefix('App')).toBeUndefined();
        expect(prefix('')).toBeUndefined();
        expect(prefix('app')).toBe(
            'Start with a capital letter and use only letters and numbers, up to 20 characters, like App',
        );
    });
});
