import {
    chmodSync,
    existsSync,
    mkdirSync,
    readlinkSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
    existingAt,
    removeFile,
    replaceFile,
    writeNewFile,
} from '../src/project/files';
import {
    cleanupProjects,
    listFiles,
    modeOf,
    readText,
    tempDir,
} from './helpers/project';

afterEach(cleanupProjects);

describe('existingAt', () => {
    test('tells files, absent paths and everything else apart', () => {
        const dir = tempDir();

        writeFileSync(join(dir, 'file'), 'x');
        mkdirSync(join(dir, 'dir'));
        symlinkSync(join(dir, 'file'), join(dir, 'link'));

        expect(existingAt(join(dir, 'file'))).toBe('file');
        expect(existingAt(join(dir, 'missing'))).toBe('absent');
        expect(existingAt(join(dir, 'dir'))).toBe('other');
        expect(existingAt(join(dir, 'link'))).toBe('other');
    });
});

describe('writeNewFile', () => {
    test('creates a new file', () => {
        const dir = tempDir();

        writeNewFile(join(dir, 'new.txt'), 'hello');

        expect(readText(dir, 'new.txt')).toBe('hello');
    });

    test('refuses an existing file and leaves it alone', () => {
        const dir = tempDir();

        writeFileSync(join(dir, 'a.txt'), 'mine');

        expect(() => writeNewFile(join(dir, 'a.txt'), 'theirs')).toThrow();
        expect(readText(dir, 'a.txt')).toBe('mine');
    });

    test('refuses a symlink and leaves its target alone', () => {
        const dir = tempDir();

        writeFileSync(join(dir, 'target.txt'), 'mine');
        symlinkSync(join(dir, 'target.txt'), join(dir, 'link.txt'));

        expect(() => writeNewFile(join(dir, 'link.txt'), 'theirs')).toThrow();
        expect(readText(dir, 'target.txt')).toBe('mine');
    });

    test('refuses a dangling symlink and creates no target', () => {
        const dir = tempDir();

        symlinkSync(join(dir, 'gone.txt'), join(dir, 'link.txt'));

        expect(() => writeNewFile(join(dir, 'link.txt'), 'x')).toThrow();
        expect(existsSync(join(dir, 'gone.txt'))).toBe(false);
    });
});

describe('replaceFile', () => {
    test('replaces a regular file, keeps its mode and leaves no temp file', () => {
        const dir = tempDir();

        writeFileSync(join(dir, 'a.json'), 'old');
        chmodSync(join(dir, 'a.json'), 0o640);

        replaceFile(join(dir, 'a.json'), 'new');

        expect(readText(dir, 'a.json')).toBe('new');
        expect(modeOf(dir, 'a.json')).toBe(0o640);
        expect(listFiles(dir)).toEqual(['a.json']);
    });

    test('accepts bytes', () => {
        const dir = tempDir();

        writeFileSync(join(dir, 'a.txt'), 'old');

        replaceFile(join(dir, 'a.txt'), Buffer.from('new'));

        expect(readText(dir, 'a.txt')).toBe('new');
    });

    test('refuses a symlink and leaves the link and target alone', () => {
        const dir = tempDir();

        writeFileSync(join(dir, 'target.json'), 'mine');
        symlinkSync(join(dir, 'target.json'), join(dir, 'link.json'));

        expect(() => replaceFile(join(dir, 'link.json'), 'theirs')).toThrow();
        expect(readText(dir, 'target.json')).toBe('mine');
        expect(readlinkSync(join(dir, 'link.json'))).toBe(
            join(dir, 'target.json'),
        );
        expect(listFiles(dir)).toEqual(['link.json', 'target.json']);
    });

    test('refuses a missing file', () => {
        const dir = tempDir();

        expect(() => replaceFile(join(dir, 'missing'), 'x')).toThrow();
        expect(listFiles(dir)).toEqual([]);
    });

    // Root ignores directory permissions, so the write can't be made to fail.
    // The rename failing is covered in files-rename.test.ts.
    test.skipIf(process.getuid?.() === 0)(
        "leaves the original alone when the temp file can't be written",
        () => {
            const dir = tempDir();

            writeFileSync(join(dir, 'a.txt'), 'old');
            chmodSync(dir, 0o500);

            try {
                expect(() => replaceFile(join(dir, 'a.txt'), 'new')).toThrow();
            } finally {
                chmodSync(dir, 0o700);
            }

            expect(readText(dir, 'a.txt')).toBe('old');
            expect(listFiles(dir)).toEqual(['a.txt']);
        },
    );
});

describe('removeFile', () => {
    test('removes a regular file', () => {
        const dir = tempDir();

        writeFileSync(join(dir, 'a.json'), '{}');
        removeFile(join(dir, 'a.json'));

        expect(listFiles(dir)).toEqual([]);
    });

    test('refuses a directory', () => {
        const dir = tempDir();

        mkdirSync(join(dir, 'a.json'));

        expect(() => removeFile(join(dir, 'a.json'))).toThrow();
        expect(listFiles(dir)).toEqual(['a.json']);
    });

    test('refuses a symlink and leaves its target alone', () => {
        const dir = tempDir();

        writeFileSync(join(dir, 'target.json'), '{}');
        symlinkSync(join(dir, 'target.json'), join(dir, 'link.json'));

        expect(() => removeFile(join(dir, 'link.json'))).toThrow();
        expect(listFiles(dir)).toEqual(['link.json', 'target.json']);
    });
});
