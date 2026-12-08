import config from '@jakezneal/oxlint-config';
import { defineConfig } from 'oxlint';

export default defineConfig({
    extends: [config],
    ignorePatterns: [
        'dist/',
        'build/',
        'coverage/',
        'node_modules/',
        '.claude/',
    ],
});
