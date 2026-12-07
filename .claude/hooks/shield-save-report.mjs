import {
    closeSync,
    constants,
    lstatSync,
    mkdirSync,
    openSync,
    readFileSync,
    renameSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { isAbsolute, join } from 'node:path';

const ROLE_TYPE = /^shield-[a-z-]+$/;
const AGENT_ID = /^[A-Za-z0-9_-]+$/;
const HookEvent = {
    PostToolUse: 'PostToolUse',
    SubagentStop: 'SubagentStop',
};

const isObject = (value) =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

function reportIn(input) {
    if (
        input.hook_event_name === HookEvent.PostToolUse &&
        input.tool_name === 'SubagentHandback'
    )
        return input.tool_input?.message;
    // In auto mode the report is the hand-back, and the final text would overwrite it.
    if (
        input.hook_event_name === HookEvent.SubagentStop &&
        input.permission_mode !== 'auto'
    )
        return input.last_assistant_message;
    return undefined;
}

function inboxIn(projectDir) {
    let dir = projectDir;
    for (const name of ['.shield', 'inbox']) {
        dir = join(dir, name);
        // One level at a time: a recursive mkdir would follow a symlinked .shield out of the project.
        if (!lstatSync(dir, { throwIfNoEntry: false })) mkdirSync(dir);
        if (!lstatSync(dir).isDirectory()) return undefined;
    }
    return dir;
}

// O_EXCL refuses whatever is already there, and the rename replaces the folder entry rather than
// writing through it.
function write(path, message) {
    const temp = `${path}.tmp`;
    rmSync(temp, { force: true });
    try {
        const file = openSync(
            temp,
            constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL,
        );
        try {
            writeFileSync(file, Buffer.from(message, 'utf8'));
        } finally {
            closeSync(file);
        }
        renameSync(temp, path);
    } catch (error) {
        rmSync(temp, { force: true });
        throw error;
    }
}

function save(input, projectDir) {
    if (!isObject(input)) return;
    const message = reportIn(input);
    const { agent_type: type, agent_id: id } = input;
    if (typeof type !== 'string' || !ROLE_TYPE.test(type)) return;
    if (typeof id !== 'string' || !AGENT_ID.test(id)) return;
    if (typeof message !== 'string' || message === '') return;
    if (!projectDir || !isAbsolute(projectDir)) return;
    const inbox = inboxIn(projectDir);
    if (inbox !== undefined) write(join(inbox, `${id}.md`), message);
}

// Silent and always successful: whatever goes wrong, the Dispatcher writes the report itself,
// and a hook's output or exit code must never disturb the role.
try {
    save(JSON.parse(readFileSync(0, 'utf8')), process.env.CLAUDE_PROJECT_DIR);
} catch {}
