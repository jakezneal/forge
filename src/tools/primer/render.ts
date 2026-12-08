import {
    lstatSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    detectContext,
    prime,
    PrimerContextError,
    type PackageManagerType,
} from '@jakezneal/primer';
import { ForgeError } from '../../errors';
import {
    AGENTS_FILE,
    CLAUDE_DIR,
    CLAUDE_FILE,
    SKILLS_DIR,
    type RenderBasis,
} from './detect';
import type { PrimerSettings } from './settings';
import type { SkillFile, SkillTree } from './skills';

export interface PrimerFiles {
    agentsMd: string;
    claudeMd: string;
    /** The chosen skills as Primer installs them, in the order asked for. */
    skills: SkillTree[];
}

export interface RenderOptions {
    /** What Primer would detect in the project, rebuilt in the temp folder. */
    basis: RenderBasis;
    /** Primer's skills to render. */
    skills?: readonly string[];
}

const PACKAGE_JSON = 'package.json';
const GO_MOD = 'go.mod';

/** The lockfile that makes Primer detect each package manager without a `package.json`. */
const LOCKFILES: Record<PackageManagerType, string | undefined> = {
    pnpm: 'pnpm-lock.yaml',
    yarn: 'yarn.lock',
    bun: 'bun.lock',
    npm: undefined,
};

/**
 * The smallest files that make Primer detect the project's package manager,
 * dependency files and Hola command in the temp folder. Nothing is copied
 * from the project.
 */
const writeStandIns = (temp: string, basis: RenderBasis): void => {
    if (basis.dependencyFiles.includes(PACKAGE_JSON)) {
        writeFileSync(
            join(temp, PACKAGE_JSON),
            JSON.stringify({
                packageManager: basis.packageManager,
                ...(basis.makeComponentScript
                    ? { scripts: { 'make:component': 'hola make:component' } }
                    : {}),
            }),
        );
    } else {
        const lockfile = LOCKFILES[basis.packageManager];

        if (lockfile !== undefined) {
            writeFileSync(join(temp, lockfile), '');
        }
    }

    if (basis.dependencyFiles.includes(GO_MOD)) {
        writeFileSync(join(temp, GO_MOD), '');
    }
};

const sameList = (a: readonly string[], b: readonly string[]): boolean =>
    a.length === b.length && a.every((item, index) => item === b[index]);

/** Stops unless Primer detects the same basis in the temp folder as in the project. */
const checkDetection = (temp: string, basis: RenderBasis): void => {
    const detected = detectContext(temp);
    let different: string | undefined;

    if (detected.packageManager !== basis.packageManager) {
        different = 'package manager';
    } else if (!sameList(detected.dependencyFiles, basis.dependencyFiles)) {
        different = 'dependency file list';
    } else if (detected.holaCommand !== basis.holaCommand) {
        different = 'Hola command';
    }

    if (different !== undefined) {
        throw new ForgeError(
            `Forge couldn't render Primer's files for this project (Primer detected a different ${different}). Nothing was changed.`,
        );
    }
};

const notPlain = (name: string): ForgeError =>
    new ForgeError(
        `Primer's skill ${name} has something that isn't a regular file or folder, so Forge didn't add it.`,
    );

/** A skill as Primer installed it: only regular files and folders, never followed links. */
const readSkill = (skills: string, name: string): SkillTree => {
    const root = join(skills, name);
    const files: SkillFile[] = [];

    if (!lstatSync(root).isDirectory()) {
        throw notPlain(name);
    }

    const walk = (relative: readonly string[]): void => {
        for (const entry of readdirSync(join(root, ...relative), {
            withFileTypes: true,
        })) {
            const parts = [...relative, entry.name];

            if (entry.isDirectory()) {
                walk(parts);
            } else if (entry.isFile()) {
                files.push({
                    path: parts.join('/'),
                    bytes: readFileSync(join(root, ...parts)),
                });
            } else {
                throw notPlain(name);
            }
        }
    };

    walk([]);
    files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

    return { name, files };
};

/**
 * Primer's `AGENTS.md`, `CLAUDE.md` and chosen skills for the settings.
 * Primer writes them into a new private temp folder, never the project, with
 * stand-in files so its detection there matches the project's. The folder is
 * removed afterwards, even when Primer or the check fails.
 */
export const renderPrimer = async (
    settings: PrimerSettings,
    { basis, skills = [] }: RenderOptions,
    tempRoot: string = tmpdir(),
): Promise<PrimerFiles> => {
    const temp = mkdtempSync(join(tempRoot, 'forge-primer-'));

    try {
        writeStandIns(temp, basis);
        checkDetection(temp, basis);

        const result = await prime({
            cwd: temp,
            context: { ...settings, skills: [...skills] },
            force: false,
        });
        const skillsDir = join(temp, CLAUDE_DIR, SKILLS_DIR);

        for (const name of skills) {
            if (!result.skills.installed.includes(name)) {
                throw new ForgeError(
                    `Primer couldn't render the skill ${name}, so Forge didn't add it.`,
                );
            }
        }

        return {
            agentsMd: readFileSync(join(temp, AGENTS_FILE), 'utf-8'),
            claudeMd: readFileSync(join(temp, CLAUDE_FILE), 'utf-8'),
            skills: skills.map((name) => readSkill(skillsDir, name)),
        };
    } catch (error) {
        if (error instanceof PrimerContextError) {
            throw new ForgeError(
                `Primer couldn't use the context: ${error.problems.join('; ')}`,
            );
        }

        throw error;
    } finally {
        rmSync(temp, { recursive: true, force: true });
    }
};
