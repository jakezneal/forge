import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
    inspectIgnore,
    LOCKFILES,
    missingLockfiles,
} from '../src/tools/prettier/ignore';
import { cleanupProjects, createProject } from './helpers/project';

afterEach(cleanupProjects);

describe('missingLockfiles', () => {
    test('lists the five names in a fixed order', () => {
        expect(LOCKFILES).toEqual([
            'package-lock.json',
            'pnpm-lock.yaml',
            'yarn.lock',
            'bun.lock',
            'bun.lockb',
        ]);
    });

    test('returns nothing when all five are present', () => {
        expect(missingLockfiles(`${LOCKFILES.join('\n')}\n`)).toEqual([]);
    });

    test('returns every name for an empty file', () => {
        expect(missingLockfiles('')).toEqual([...LOCKFILES]);
    });

    test('counts /name, padded names and !name as present', () => {
        expect(
            missingLockfiles(
                '/pnpm-lock.yaml\n  yarn.lock  \n!package-lock.json\n',
            ),
        ).toEqual(['bun.lock', 'bun.lockb']);
    });

    test("doesn't count other names or comments", () => {
        expect(
            missingLockfiles(
                'pnpm-lock.yaml.bak\n# pnpm-lock.yaml\nbun.lockb\n',
            ),
        ).toEqual([
            'package-lock.json',
            'pnpm-lock.yaml',
            'yarn.lock',
            'bun.lock',
        ]);
    });

    test('reads CRLF lines and a BOM', () => {
        expect(
            missingLockfiles('\uFEFFpnpm-lock.yaml\r\nyarn.lock\r\n'),
        ).toEqual(['package-lock.json', 'bun.lock', 'bun.lockb']);
    });

    test('keeps the fixed order whatever order the file uses', () => {
        expect(missingLockfiles('bun.lock\nyarn.lock\n')).toEqual([
            'package-lock.json',
            'pnpm-lock.yaml',
            'bun.lockb',
        ]);
    });
});

describe('inspectIgnore', () => {
    test('reports a missing file', () => {
        expect(inspectIgnore(createProject())).toEqual({ kind: 'absent' });
    });

    test('reads a regular file and its missing names', () => {
        const cwd = createProject({
            files: { '.prettierignore': 'dist\nyarn.lock\n' },
        });

        expect(inspectIgnore(cwd)).toEqual({
            kind: 'file',
            bytes: Buffer.from('dist\nyarn.lock\n'),
            contents: 'dist\nyarn.lock\n',
            missing: [
                'package-lock.json',
                'pnpm-lock.yaml',
                'bun.lock',
                'bun.lockb',
            ],
        });
    });

    test('reports a symlink as not regular', () => {
        const cwd = createProject({ files: { 'ignore-target': 'dist\n' } });

        symlinkSync(join(cwd, 'ignore-target'), join(cwd, '.prettierignore'));

        expect(inspectIgnore(cwd)).toEqual({ kind: 'notRegular' });
    });

    test('reports a directory as not regular', () => {
        const cwd = createProject();

        mkdirSync(join(cwd, '.prettierignore'));
        writeFileSync(join(cwd, '.prettierignore', 'x'), '');

        expect(inspectIgnore(cwd)).toEqual({ kind: 'notRegular' });
    });
});
