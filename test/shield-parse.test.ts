import { describe, expect, test } from 'vitest';
import { ForgeError } from '../src/errors';
import {
    cleanStderr,
    parseDryRun,
    readShieldCatalogue,
    refusedPaths,
} from '../src/tools/shield/run';
import {
    clashStderr,
    existingAgentsDryRun as existingAgents,
    freshDryRun as fresh,
    upToDateDryRun as upToDate,
} from './helpers/shield';

describe('parseDryRun (AC4, AC7)', () => {
    test('reads every change and note of a fresh install', () => {
        const plan = parseDryRun(fresh);

        expect(plan).not.toBe('up-to-date');
        expect(plan).toBeDefined();

        if (plan === undefined || plan === 'up-to-date') {
            return;
        }

        expect(plan.count).toBe(33);
        expect(plan.notes).toEqual([
            "this isn't a git repository; shield's branch and review steps work best with git",
        ]);
        expect(plan.changes).toHaveLength(33);
        expect(plan.changes[0]).toEqual({
            label: 'added',
            path: '.agents/README.md',
        });
        expect(plan.changes.slice(-4)).toEqual([
            { label: 'created', path: 'AGENTS.md' },
            { label: 'created', path: 'CLAUDE.md' },
            { label: 'created', path: '.gitignore' },
            { label: 'written', path: '.agents/shield.manifest' },
        ]);
    });

    test('reads an updated AGENTS.md', () => {
        expect(parseDryRun(existingAgents)).toEqual({
            changes: [
                { label: 'created', path: '.memory/workflow.md' },
                { label: 'updated', path: 'AGENTS.md' },
                { label: 'created', path: 'CLAUDE.md' },
                { label: 'created', path: '.gitignore' },
                { label: 'written', path: '.agents/shield.manifest' },
            ],
            notes: [
                "this isn't a git repository; shield's branch and review steps work best with git",
            ],
            count: 33,
        });
    });

    test('keeps every note, in order', () => {
        const stdout = [
            'Dry run: nothing will be changed.',
            '  note      first note',
            '  added     .agents/README.md',
            '  note      second   note',
            '',
            'Dry run complete: 1 change(s) would be made.',
        ].join('\n');

        expect(parseDryRun(stdout)).toEqual({
            changes: [{ label: 'added', path: '.agents/README.md' }],
            notes: ['first note', 'second   note'],
            count: 1,
        });
    });

    test('reads Already up to date.', () => {
        expect(parseDryRun(upToDate)).toBe('up-to-date');
    });

    test('reads CRLF line endings', () => {
        expect(parseDryRun(upToDate.replace(/\n/g, '\r\n'))).toBe('up-to-date');
        expect(parseDryRun(fresh.replace(/\n/g, '\r\n'))).toMatchObject({
            count: 33,
        });
    });

    test.each([
        ['an empty stdout', ''],
        [
            'a missing last line',
            fresh.replace('Dry run complete: 33 change(s) would be made.', ''),
        ],
        ['text after the last line', `${fresh}Something else\n`],
        [
            'a different count wording',
            fresh.replace('33 change(s) would be made.', '33 changes.'),
        ],
        [
            'a count that is not a number',
            fresh.replace('33 change', 'many change'),
        ],
    ])('returns undefined for %s', (_name, stdout) => {
        expect(parseDryRun(stdout)).toBeUndefined();
    });

    test('passes an unknown label through as text', () => {
        const stdout = [
            '  linked    .claude/skills/shield',
            '  created   AGENTS.md',
            'Dry run complete: 2 change(s) would be made.',
        ].join('\n');

        expect(parseDryRun(stdout)).toEqual({
            changes: [
                { label: 'linked', path: '.claude/skills/shield' },
                { label: 'created', path: 'AGENTS.md' },
            ],
            notes: [],
            count: 2,
        });
    });

    test('ignores lines that are not change lines', () => {
        const stdout = [
            'Dry run: nothing will be changed.',
            'Installing shield 0.28.0 into /tmp/demo for: claude',
            '    deeper    indented line',
            ' added one space',
            '  created   AGENTS.md',
            'Dry run complete: 1 change(s) would be made.',
        ].join('\n');

        expect(parseDryRun(stdout)).toEqual({
            changes: [{ label: 'created', path: 'AGENTS.md' }],
            notes: [],
            count: 1,
        });
    });

    test('removes control characters from paths and notes', () => {
        const stdout = [
            '  created   \u001b[31mAGENTS.md\u001b[0m',
            '  note      bell\u0007 and \u202Ebidi',
            'Dry run complete: 1 change(s) would be made.',
        ].join('\n');

        expect(parseDryRun(stdout)).toEqual({
            changes: [{ label: 'created', path: 'AGENTS.md' }],
            notes: ['bell and bidi'],
            count: 1,
        });
    });
});

describe('refusedPaths (R10)', () => {
    test("reads the path from shield 0.28.0's clash message", () => {
        expect(refusedPaths(clashStderr)).toEqual(['.agents/README.md']);
    });

    test('reads every list, one path per line indented by two spaces', () => {
        const stderr = [
            "shield won't write through symlinks that point to nothing:",
            '  .claude/skills/shield/SKILL.md',
            '  .memory/project.md',
            "shield can't write a file where there is a folder:",
            '  AGENTS.md',
            'error: nothing was changed. Remove or repair these links, and move or remove these folders, then rerun.',
            '',
        ].join('\n');

        expect(refusedPaths(stderr)).toEqual([
            '.claude/skills/shield/SKILL.md',
            '.memory/project.md',
            'AGENTS.md',
        ]);
    });

    test('ignores lines that are not indented by exactly two spaces', () => {
        expect(
            refusedPaths(
                'warning: something\n   deeper\n\tTabbed\n  \nerror: boom\n',
            ),
        ).toEqual([]);
    });

    test('removes control characters and trailing space', () => {
        expect(
            refusedPaths(
                '\u001b[2m  .claude/skills/x.md\u001b[0m  \r\nerror: x\n',
            ),
        ).toEqual(['.claude/skills/x.md']);
    });
});

describe('cleanStderr (AC6)', () => {
    test('keeps shield 0.28.0 refusal text as it is, trimmed', () => {
        expect(cleanStderr(clashStderr)).toBe(clashStderr.trim());
    });

    test('removes ANSI escapes and control characters, keeping newlines', () => {
        expect(
            cleanStderr(
                '\u001b[1m\u001b[31merror:\u001b[0m bad\r\nline\ttwo\u0000\u0007\u009b\u202E\u2066 end\n\n',
            ),
        ).toBe('error: bad\nlinetwo end');
    });

    test('caps the text at 40 lines, keeping the first lines and the last', () => {
        const lines = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`);
        const cleaned = cleanStderr(
            `\u001b[31m${lines.join('\n')}\u001b[0m\n`,
        ).split('\n');

        expect(cleaned).toHaveLength(40);
        expect(cleaned.slice(0, 38)).toEqual(lines.slice(0, 38));
        expect(cleaned[38]).toBe('(21 more lines)');
        expect(cleaned[39]).toBe('line 60');
    });

    test('leaves 40 lines alone', () => {
        const lines = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`);

        expect(cleanStderr(lines.join('\n'))).toBe(lines.join('\n'));
    });

    test('returns an empty string for blank stderr', () => {
        expect(cleanStderr(' \n\n')).toBe('');
    });
});
// Shaped like shield 0.28.0's `@jakezneal/shield/catalogue` exports: named
// `groups` (each with its roles) and `roles`, all frozen.
const role = (
    id: string,
    name: string,
    group: string,
    requires: string[] = [],
) => ({
    id,
    name,
    description: 'ignored',
    group,
    requires,
});

const group = (
    id: string,
    name: string,
    roles: ReturnType<typeof role>[] = [],
) => ({ id, name, roles });

const engineering = group('engineering', 'Engineering', [
    role('architect', 'Architect', 'engineering'),
    role('developer', 'Developer', 'engineering'),
]);

const design = group('design', 'Design', [
    role('designer', 'Designer', 'design', ['architect']),
    role('ux-designer', 'UX Designer', 'design'),
]);

const catalogueModule = (groups: unknown[]) => ({
    groups,
    roles: groups.flatMap((entry) =>
        typeof entry === 'object' &&
        entry !== null &&
        Array.isArray((entry as { roles?: unknown }).roles)
            ? (entry as { roles: unknown[] }).roles
            : [],
    ),
});

const deepFreeze = <T>(value: T): T => {
    if (typeof value === 'object' && value !== null) {
        for (const child of Object.values(value)) {
            deepFreeze(child);
        }

        Object.freeze(value);
    }

    return value;
};

describe('readShieldCatalogue', () => {
    const expected = [
        {
            id: 'engineering',
            name: 'Engineering',
            roles: ['Architect', 'Developer'],
        },
        {
            id: 'design',
            name: 'Design',
            roles: ['Designer', 'UX Designer'],
        },
    ];

    test('returns the groups in order with their role names in order', () => {
        expect(
            readShieldCatalogue(catalogueModule([engineering, design])),
        ).toEqual(expected);
    });

    test('reads frozen exports, as shield gives them', () => {
        expect(
            readShieldCatalogue(
                deepFreeze(
                    catalogueModule([
                        structuredClone(engineering),
                        structuredClone(design),
                    ]),
                ),
            ),
        ).toEqual(expected);
    });

    test('a group with no roles is kept', () => {
        expect(readShieldCatalogue(catalogueModule([group('a', 'A')]))).toEqual(
            [{ id: 'a', name: 'A', roles: [] }],
        );
    });

    const unreadable =
        "Forge couldn't read shield's role catalogue. Update Forge.";

    test.each([
        ['no module', undefined],
        ['a module that is not an object', 'x'],
        ['no groups export', { roles: engineering.roles }],
        [
            "shield 0.26.0's single catalogue export",
            {
                catalogue: {
                    groups: [{ id: 'engineering', name: 'Engineering' }],
                    roles: engineering.roles,
                },
            },
        ],
        ['groups that are not an array', { groups: {}, roles: [] }],
        ['no groups', catalogueModule([])],
        ['a group that is not an object', catalogueModule(['engineering'])],
        ['a group id with capitals', catalogueModule([group('Eng', 'Eng')])],
        ['a group id with a comma', catalogueModule([group('a,b', 'A')])],
        [
            'a group id starting with a dash',
            catalogueModule([group('-x', 'X')]),
        ],
        ['a duplicate group id', catalogueModule([engineering, engineering])],
        ['an empty group name', catalogueModule([group('a', '')])],
        [
            'a group name over 60 characters',
            catalogueModule([group('a', 'x'.repeat(61))]),
        ],
        [
            'a group name with a control character',
            catalogueModule([group('a', 'A\u001b[31m')]),
        ],
        [
            'a group whose roles are not an array',
            catalogueModule([{ id: 'a', name: 'A', roles: {} }]),
        ],
        ['a group without roles', catalogueModule([{ id: 'a', name: 'A' }])],
        [
            'a role that is not an object',
            catalogueModule([{ id: 'a', name: 'A', roles: ['architect'] }]),
        ],
        [
            'a role in another group',
            catalogueModule([
                group('engineering', 'Engineering', [
                    role('architect', 'Architect', 'design'),
                ]),
            ]),
        ],
        [
            'a role with a bad id',
            catalogueModule([
                group('engineering', 'Engineering', [
                    role('Arch itect', 'Architect', 'engineering'),
                ]),
            ]),
        ],
        [
            'a role name with non-ASCII text',
            catalogueModule([
                group('engineering', 'Engineering', [
                    role('architect', 'Archit\u00e9ct', 'engineering'),
                ]),
            ]),
        ],
        [
            'a role whose requires is not a string array',
            catalogueModule([
                group('engineering', 'Engineering', [
                    {
                        ...role('architect', 'Architect', 'engineering'),
                        requires: [1] as unknown as string[],
                    },
                ]),
            ]),
        ],
        [
            'a role without requires',
            catalogueModule([
                {
                    id: 'engineering',
                    name: 'Engineering',
                    roles: [
                        {
                            id: 'architect',
                            name: 'Architect',
                            group: 'engineering',
                        },
                    ],
                },
            ]),
        ],
    ])('throws for %s', (_name, module) => {
        expect(() => readShieldCatalogue(module)).toThrow(ForgeError);
        expect(() => readShieldCatalogue(module)).toThrow(unreadable);
    });

    test('accepts a group name of exactly 60 printable characters', () => {
        const name = `A ${'x'.repeat(57)}~`;

        expect(
            readShieldCatalogue(catalogueModule([group('a', name)])),
        ).toEqual([{ id: 'a', name, roles: [] }]);
    });
});
