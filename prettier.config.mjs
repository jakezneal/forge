import sharedConfig from '@jakezneal/prettier-config';

/**
 * @see https://prettier.io/docs/configuration
 * @type {import('prettier').Config}
 */
const config = {
    ...sharedConfig,
    plugins: [
        'prettier-plugin-packagejson',
        '@ianvs/prettier-plugin-sort-imports',
    ],
};

export default config;
