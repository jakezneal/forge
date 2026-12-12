export interface ToolMessage {
    level: 'success' | 'info' | 'warn';
    text: string;
}

export interface ToolPlanSummary {
    /**
     * The heading to show above the lines. Without it, the tool's label.
     * `forge add` ignores it.
     */
    title?: string;
    /**
     * The question to ask. Without it, `Update <label>?` for `forge update`.
     * `forge add` ignores it.
     */
    question?: string;
    /** What the tool will do, one line per change. */
    lines: string[];
    /** True when the plan deletes or removes something. */
    destructive: boolean;
}

export interface ToolRunOptions {
    cwd: string;
    force: boolean;
    /** Asks before anything changes. Without it, the tool applies its plan. */
    confirm?: (summary: ToolPlanSummary) => Promise<boolean>;
}

export interface ToolUpdateOptions {
    cwd: string;
    /** Asks before anything changes. Without it, the tool applies its plan. */
    confirm?: (summary: ToolPlanSummary) => Promise<boolean>;
}

/** How `forge update` updates a tool Forge set up earlier. */
export interface ToolUpdater {
    /**
     * Whether the tool is set up in `cwd`, so there is something to update.
     * Read-only: never prompts, installs, writes or starts a process.
     */
    isInstalled: (cwd: string) => boolean | Promise<boolean>;
    /** Plans, confirms and applies the update, then returns the lines to report. */
    run: (options: ToolUpdateOptions) => Promise<ToolMessage[]>;
}

/** How the `forge add` picker starts a tool. */
export interface ToolStatus {
    /** Whether the picker starts with this tool ticked. */
    ticked: boolean;
    /** Why it starts unticked, added to its picker hint. */
    note?: string;
}

export interface Tool {
    name: string;
    /** The tool's display name, such as `Prettier`. */
    label: string;
    description: string;
    /** Plans, confirms and applies, then returns the lines to report. */
    run: (options: ToolRunOptions) => Promise<ToolMessage[]>;
    /**
     * Whether the picker starts with this tool ticked. Read-only: never
     * prompts, installs, writes or starts a process.
     */
    status: (cwd: string) => Promise<ToolStatus>;
    /** How `forge update` updates the tool. Only tools Forge can update have it. */
    update?: ToolUpdater;
}
