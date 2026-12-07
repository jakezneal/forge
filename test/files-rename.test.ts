import * as fs from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { replaceFile } from '../src/project/files';
import { cleanupProjects, listFiles, modeOf, tempDir } from './helpers/project';

// Only renameSync is replaced, and it calls the real one unless a test says otherwise.
vi.mock('node:fs', async (importOriginal) => {
    const actual = await importOriginal<typeof import('node:fs')>();

    return { ...actual, renameSync: vi.fn(actual.renameSync) };
});

afterEach(() => {
    vi.mocked(fs.renameSync).mockClear();
    cleanupProjects();
});

describe('replaceFile when the rename fails', () => {
    test('removes the temp file and leaves the original unchanged', () => {
        const dir = tempDir();
        const path = join(dir, 'package.json');
        const original = Buffer.from('\uFEFF{\r\n\t"name": "old"\r\n}');

        fs.writeFileSync(path, original);
        fs.chmodSync(path, 0o640);
        vi.mocked(fs.renameSync).mockImplementationOnce(() => {
            throw Object.assign(new Error('rename failed'), { code: 'EXDEV' });
        });

        expect(() => replaceFile(path, '{"name": "new"}')).toThrow(
            'rename failed',
        );

        // The temp file was written, so the rename was really reached.
        expect(fs.renameSync).toHaveBeenCalledTimes(1);
        const [temp] = vi.mocked(fs.renameSync).mock.calls[0] ?? [];
        expect(String(temp)).toMatch(/package\.json\.forge-[0-9a-f]+\.tmp$/);

        expect(fs.readFileSync(path).equals(original)).toBe(true);
        expect(modeOf(dir, 'package.json')).toBe(0o640);
        expect(listFiles(dir)).toEqual(['package.json']);
    });
});
