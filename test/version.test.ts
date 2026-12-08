import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
    compareVersions,
    leadingVersion,
    projectVersion,
} from '../src/project/version';
import { cleanupProjects, createProject } from './helpers/project';

afterEach(cleanupProjects);

const installed = (cwd: string, name: string, version: string): void => {
    mkdirSync(join(cwd, 'node_modules', name), { recursive: true });
    writeFileSync(
        join(cwd, 'node_modules', name, 'package.json'),
        JSON.stringify({ name, version }),
    );
};

describe('leadingVersion', () => {
    test.each([
        ['^9.30.1', { version: '9.30.1', major: 9, minor: 30, patch: 1 }],
        ['~6.0.0', { version: '6.0.0', major: 6, minor: 0, patch: 0 }],
        ['5', { version: '5', major: 5, minor: 0, patch: 0 }],
        ['>=4.8.4', { version: '4.8.4', major: 4, minor: 8, patch: 4 }],
        ['v5.9.3', { version: '5.9.3', major: 5, minor: 9, patch: 3 }],
        ['6.x', { version: '6.x', major: 6, minor: 0, patch: 0 }],
        ['1.*.*', { version: '1.*.*', major: 1, minor: 0, patch: 0 }],
        ['catalog:', undefined],
        ['workspace:*', undefined],
        ['<6', undefined],
    ])('reads %s', (range, expected) => {
        expect(leadingVersion(range)).toEqual(expected);
    });
});

describe('compareVersions', () => {
    const v = (range: string) => {
        const version = leadingVersion(range);

        if (!version) {
            throw new Error(`Unreadable test version ${range}`);
        }

        return version;
    };

    test.each([
        ['4.8.3', '4.8.4', -1],
        ['4.8.4', '4.8.4', 0],
        ['4.8.4', '4.8.3', 1],
        ['6.0.3', '6.1.0', -1],
        ['6.1.0', '6.0.3', 1],
        ['6.1.0', '6.1.0', 0],
        ['0.1.1', '0.2.0', -1],
        ['10.0.0', '9.99.99', 1],
    ])('compares %s with %s', (a, b, expected) => {
        expect(Math.sign(compareVersions(v(a), v(b)))).toBe(expected);
    });
});

describe('projectVersion', () => {
    test('prefers the installed copy over the declared range', () => {
        const cwd = createProject();

        installed(cwd, 'eslint', '8.57.0');

        expect(projectVersion(cwd, 'eslint', '^9.30.1')).toMatchObject({
            version: '8.57.0',
            major: 8,
        });
    });

    test('reads a scoped package from node_modules', () => {
        const cwd = createProject();

        installed(cwd, '@jakezneal/eslint-config-basic', '0.1.1');

        expect(
            projectVersion(cwd, '@jakezneal/eslint-config-basic', '^0.2.0'),
        ).toMatchObject({ version: '0.1.1', minor: 1, patch: 1 });
    });

    test('falls back to the declared range', () => {
        const cwd = createProject();

        expect(projectVersion(cwd, 'typescript', '^5.9.3')).toMatchObject({
            version: '5.9.3',
        });
    });

    test("gives undefined for a range it can't read and no installed copy", () => {
        const cwd = createProject();

        expect(projectVersion(cwd, 'typescript', 'catalog:')).toBeUndefined();
    });
});
