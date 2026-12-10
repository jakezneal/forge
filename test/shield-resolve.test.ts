import { afterEach, describe, expect, test, vi } from 'vitest';
import { ForgeError } from '../src/errors';
import {
    loadShieldCatalogue,
    resolveShieldBin,
    runShield,
    shieldVersion,
} from '../src/tools/shield/run';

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
