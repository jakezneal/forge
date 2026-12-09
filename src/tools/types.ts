export interface ToolMessage {
    level: 'success' | 'info' | 'warn';
    text: string;
}

export interface ToolPlanSummary {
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
}
