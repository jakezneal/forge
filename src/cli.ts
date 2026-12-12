#!/usr/bin/env node
import { readPackageVersion } from '@jakezneal/cli-kit';
import { defineCommand, runMain } from 'citty';
import { add } from './commands/add';
import { update } from './commands/update';

const main = defineCommand({
    meta: {
        name: 'forge',
        version: readPackageVersion(
            new URL('../package.json', import.meta.url),
        ),
        description: 'Set up your usual tools and configs in any codebase',
    },
    subCommands: { add, update },
    // Bare `forge` runs `forge add`, flags included.
    default: 'add',
});

runMain(main);
