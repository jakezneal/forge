import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ForgeError } from '../src/errors';
import { memoryScriptPath } from '../src/tools/shield/memory';
import {
    loadShieldCatalogue,
    resolveShieldBin,
    runShield,
    shieldVersion,
} from '../src/tools/shield/run';
import { cleanupProjects, tempDir } from './helpers/project';

// Forge finds shield through `createRequire(import.meta.url).resolve`, so
// replacing `node:module` lets a test make that lookup fail or point at a
// file that isn't there.
const { resolve } = vi.hoisted(() => ({ resolve: vi.fn() }));

vi.mock('node:module', async (importOriginal) => ({
    ...(await importOriginal<typeof import('node:module')>()),
    createRequire: () => ({ resolve }),
}));

afterEach(() => {
    vi.resetAllMocks();
    cleanupProjects();
});

const PACKAGE_BROKEN = new ForgeError(
    "Forge couldn't find shield's installer (@jakezneal/shield). Reinstall or update Forge.",
);

const CATALOGUE_UNREADABLE = new ForgeError(
    "Forge couldn't read shield's role catalogue. Update Forge.",
);

const notFound = (): never => {
    throw Object.assign(new Error("Cannot find module '@jakezneal/shield'"), {
        code: 'MODULE_NOT_FOUND',
    });
};

describe('shield cannot be found (R6)', () => {
    test("a package that won't resolve gives the installer message", async () => {
        resolve.mockImplementation(notFound);

        expect(() => resolveShieldBin()).toThrow(PACKAGE_BROKEN);
        expect(() => shieldVersion()).toThrow(PACKAGE_BROKEN);
        await expect(runShield(['--version'], process.cwd())).rejects.toThrow(
            PACKAGE_BROKEN,
        );
        expect(resolve).toHaveBeenCalledWith('@jakezneal/shield/package.json');
    });

    test("a package.json that isn't there gives the installer message", () => {
        resolve.mockReturnValue('/nonexistent/forge-test/package.json');

        expect(() => resolveShieldBin()).toThrow(PACKAGE_BROKEN);
    });

    test("a catalogue that won't resolve gives the catalogue message", async () => {
        resolve.mockImplementation(notFound);

        await expect(loadShieldCatalogue()).rejects.toThrow(
            CATALOGUE_UNREADABLE,
        );
        expect(resolve).toHaveBeenCalledWith('@jakezneal/shield/catalogue');
    });

    test("a catalogue that won't import gives the catalogue message", async () => {
        resolve.mockReturnValue('/nonexistent/forge-test/public-catalogue.js');

        await expect(loadShieldCatalogue()).rejects.toThrow(
            CATALOGUE_UNREADABLE,
        );
    });
});

describe("Forge's copy of shield's memory script (update AC21)", () => {
    /** A stand-in package folder, with the script made by `make`. */
    const shieldPackage = (make?: (path: string) => void): string => {
        const root = tempDir('forge-shield-package-');

        writeFileSync(join(root, 'package.json'), '{}');
        mkdirSync(join(root, '.agents/scripts'), { recursive: true });
        make?.(join(root, '.agents/scripts/shield-memory.mjs'));
        resolve.mockReturnValue(join(root, 'package.json'));

        return root;
    };

    test("is the script in shield's package folder", () => {
        const root = shieldPackage((path) => writeFileSync(path, '// x\n'));

        expect(memoryScriptPath()).toBe(
            join(root, '.agents/scripts/shield-memory.mjs'),
        );
        expect(resolve).toHaveBeenCalledWith('@jakezneal/shield/package.json');
    });

    test('is undefined when the script is missing or a folder', () => {
        shieldPackage();
        expect(memoryScriptPath()).toBeUndefined();

        shieldPackage((path) => mkdirSync(path));
        expect(memoryScriptPath()).toBeUndefined();
    });

    test.skipIf(process.platform === 'win32')(
        'is undefined when the script is a symlink',
        () => {
            const outside = join(tempDir(), 'elsewhere.mjs');

            writeFileSync(outside, '// elsewhere\n');
            shieldPackage((path) => symlinkSync(outside, path));

            expect(memoryScriptPath()).toBeUndefined();
        },
    );

    test("is undefined when shield's package won't resolve", () => {
        resolve.mockImplementation(notFound);

        expect(memoryScriptPath()).toBeUndefined();
    });
});
