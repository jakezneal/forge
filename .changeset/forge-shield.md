---
'@jakezneal/forge': minor
---

`forge add shield` installs the shield agent team from `@jakezneal/shield` 0.28.0: it asks which role groups and agent tools to set up, shows shield's own plan, then runs shield's installer. It leaves an existing installation alone, stops before shield writes anything if `.agents`, `.memory`, `.skills`, a chosen tool's folder or anything already on the way to a file in shield's plan (such as `.claude/skills`) is a symlink or a file instead of a folder (and names the link, rather than suggesting shield's `--force`, when shield refuses a file behind one), works without a `package.json`, and needs Node.js 22.18 or later. shield is also in the `forge add` picker, ticked unless it's already set up. Library: `addShield`.
