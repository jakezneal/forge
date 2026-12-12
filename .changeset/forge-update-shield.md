---
'@jakezneal/forge': minor
---

New `forge update [tool...]` command, which updates tools Forge set up earlier to the versions this Forge includes. Only shield can be updated so far: `forge update shield` shows shield's own update plan, keeps the files you edited (with shield's new version beside each as `<file>.shield-new`), and refuses when the project has a newer shield than Forge's. Afterwards, it offers to move shield's older memory logs (`.memory/decisions.md` and `.memory/pitfalls.md`) into `.memory/records/`, asking separately and never with `--yes`. `forge add shield` on an existing installation now points to `forge update shield`, and the bundled shield is now 0.31.1. The library exports `updateShield`.
