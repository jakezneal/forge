export const OXLINT = 'oxlint';
export const SHARED_CONFIG = '@jakezneal/oxlint-config';

/**
 * The ranges Forge installs. They are fixed because the shared config's peer
 * range is `oxlint ~1.97.0`, and npm fails with ERESOLVE unless oxlint is
 * installed in that range in the same command. A declared oxlint older than
 * `minimum` is installed again; one at `limit` or later stops the run.
 */
export const PACKAGES = {
    [OXLINT]: { range: '~1.97.0', minimum: '1.97.0', limit: '1.98.0' },
    [SHARED_CONFIG]: { range: '^0.2.0' },
} as const satisfies Record<
    string,
    { range: string; minimum?: string; limit?: string }
>;

export type PackageName = keyof typeof PACKAGES;

/** The name and range to pass to the package manager, such as `oxlint@~1.97.0`. */
export const spec = (name: PackageName): string =>
    `${name}@${PACKAGES[name].range}`;
