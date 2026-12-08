export const HOLA = '@jakezneal/hola';

/**
 * The range Forge installs. A declared Hola, in any range, is kept as it is:
 * Forge never upgrades or version-checks it.
 */
export const HOLA_RANGE = '^1.11.0';

/** The name and range to pass to the package manager. */
export const holaSpec = (): string => `${HOLA}@${HOLA_RANGE}`;

export const SCRIPTS = {
    'make:component': 'hola make:component',
} as const;

export type ScriptName = keyof typeof SCRIPTS;
