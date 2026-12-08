import { readdirSync } from 'node:fs';
import { detectContext } from '@jakezneal/primer';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ForgeError } from '../src/errors';
import { addPrimer } from '../src/tools/primer';
import type { RenderBasis } from '../src/tools/primer/detect';
import { renderPrimer } from '../src/tools/primer/render';
import { demoSettings } from './helpers/primer';
import {
    cleanupProjects,
    createProject,
    snapshot,
    tempDir,
} from './helpers/project';

// Only detectContext is replaced, and it calls the real one unless a test says otherwise.
vi.mock('@jakezneal/primer', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@jakezneal/primer')>();

    return { ...actual, detectContext: vi.fn(actual.detectContext) };
});

afterEach(() => {
    vi.mocked(detectContext).mockClear();
    cleanupProjects();
});

const basis: RenderBasis = {
    packageManager: 'pnpm',
    dependencyFiles: ['package.json'],
    holaCommand: 'pnpm exec hola make:component',
    makeComponentScript: false,
};

const message = (difference: string): ForgeError =>
    new ForgeError(
        `Forge couldn't render Primer's files for this project (Primer detected a different ${difference}). Nothing was changed.`,
    );

/** Makes the next detectContext call (the temp folder's) return `change` on top of the real result. */
const detectInTempOnce = async (
    change: Partial<ReturnType<typeof detectContext>>,
): Promise<void> => {
    const actual =
        await vi.importActual<typeof import('@jakezneal/primer')>(
            '@jakezneal/primer',
        );

    vi.mocked(detectContext).mockImplementationOnce((cwd) => ({
        ...actual.detectContext(cwd),
        ...change,
    }));
};

describe("Primer's detection in the temp folder must match the project (AC4)", () => {
    test.each<[string, Partial<ReturnType<typeof detectContext>>]>([
        ['package manager', { packageManager: 'yarn' }],
        ['dependency file list', { dependencyFiles: [] }],
        ['Hola command', { holaCommand: 'pnpm run make:component' }],
    ])('a different %s stops and cleans up', async (difference, change) => {
        const root = tempDir('forge-root-');

        await detectInTempOnce(change);

        await expect(
            renderPrimer(demoSettings, { basis }, root),
        ).rejects.toThrow(message(difference));
        expect(readdirSync(root)).toEqual([]);
    });

    test('the package manager is checked first', async () => {
        await detectInTempOnce({
            packageManager: 'bun',
            holaCommand: 'bunx @jakezneal/hola make:component',
        });

        await expect(renderPrimer(demoSettings, { basis })).rejects.toThrow(
            message('package manager'),
        );
    });

    test('addPrimer writes nothing', async () => {
        const cwd = createProject({
            manifest: {
                name: 'demo-lib',
                description: 'a tiny maths library',
                devDependencies: { typescript: '^5.9.0' },
            },
        });
        const before = snapshot(cwd);
        const actual =
            await vi.importActual<typeof import('@jakezneal/primer')>(
                '@jakezneal/primer',
            );

        // The project's own detection is real; the temp folder's Hola command differs.
        vi.mocked(detectContext)
            .mockImplementationOnce(actual.detectContext)
            .mockImplementationOnce((cwd) => ({
                ...actual.detectContext(cwd),
                holaCommand: 'pnpm run make:component',
            }));

        await expect(addPrimer({ cwd })).rejects.toThrow(
            message('Hola command'),
        );
        expect(snapshot(cwd)).toEqual(before);
    });
});
