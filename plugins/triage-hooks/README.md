# triage-hooks

Holds a risky commit an agent is about to make until you approve it, with plain command hooks instead of the mod API. It scores the change exactly as [triage-gate](../triage-gate) does without a TypeSafe key: lines, files and areas changed, how many code files use the changed ones, build, config and schema paths, and sensitive paths (auth, secrets, `.env` ...).

Use it where the mod can't run: a Claude Code build without mods, and Codex. In Claude Code, install the mod or this plugin, not both, or every commit is judged twice.

## What it does

When the agent runs a shell command that commits, the hook judges what that commit would take, the same way the mod does:

- **No review trigger or review recommended:** the commit goes through, and the hook prints nothing.
- **Hold:** the commit is refused. The agent is told why and to stop, and to tell you how to approve.

To approve, run this in the repository from your own terminal, then ask the agent to commit again:

```
node "<plugin folder>/dist/triage-hook.mjs" approve
```

The exact command is in the hold message. An approval covers that exact change: one more edit and the next commit is judged again. The hook refuses any agent command that runs `approve` or writes the approval list.

Holds and approvals live in the repository's git folder (`.git/triage-gate/`), so the tree stays clean. Any error inside the hook lets the commit through.

## Install

Needs Node 20 or later and git.

```
/plugin install triage-hooks --marketplace a-pavithraa/triage-gate
```

### Codex

Codex reads user hooks from `~/.codex/hooks.json` (or `$CODEX_HOME/hooks.json`). From a clone of this repository:

```
node plugins/triage-hooks/dist/triage-hook.mjs install-codex
```

It adds one `PreToolUse` entry on `Bash` and leaves the rest of the file alone. Then run `/hooks` in Codex and trust it; Codex asks again after each update. `uninstall-codex` removes the entry.

## Next to the mod

The mod also has a pane, a toast when a review is recommended, `/gate codex`, and Jev's judgements with a key. This plugin has only the hold and the approval.

## Development

`dist/triage-hook.mjs` is built from `src/` and the mod's own `shell.ts`, `blast.ts`, `verdict.ts` and `change.ts`, and committed so users need only Node:

```
bun run build
bun test
```

A test fails when `dist/` differs from a fresh build.
