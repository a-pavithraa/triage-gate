# triage-hooks

Holds a risky commit an agent is about to make until you approve it, with plain command hooks instead of the mod API. It scores the change exactly as [triage-gate](../triage-gate) does without a TypeSafe key: lines, files and areas changed, how many code files use the changed ones, build, config and schema paths, and sensitive paths (auth, secrets, `.env` ...).

Use it where the mod can't run: a Claude Code build without mods, Codex and Kiro CLI. In Claude Code, install the mod or this plugin, not both, or every commit is judged twice.

## What it does

When the agent runs a shell command that commits, the hook judges what that commit would take, the same way the mod does:

- **No review trigger or review recommended:** the commit goes through, and the hook prints nothing.
- **Hold:** the commit is refused. The agent is told why and to stop, and to tell you how to approve.

To approve, run this in the repository from your own terminal, then ask the agent to commit again:

```
node "<plugin folder>/dist/triage-hook.mjs" approve
```

The exact command is in the hold message. An approval covers that exact change: one more edit and the next commit is judged again. The hook refuses an agent shell command that names `triage-hook.mjs approve` or the `triage-gate/approved` file. That stops an agent copying the approve command from the hold message; it does not stop one set on working around the hold, for example by writing the file through an editing tool or a script. Like every hook, it is a guard rail, not a lock.

The hold also tells the agent to run a review before you approve:

```
node "<plugin folder>/dist/triage-hook.mjs" review [focus]
```

It runs triage-gate's `/gate codex` prompt in a fresh process: the flagged files first, at most 15, the repository's `REVIEW.md` as committed at `HEAD`, a finding only when it traces from an entry point to a wrong result, at most 5. The reviewer is `codex exec review` when Codex is installed, else `claude -p`, else `kiro-cli chat --no-interactive`; `TRIAGE_REVIEWER=codex`, `claude` or `kiro` picks one. Kiro is trusted with its read, grep and glob tools only, never its shell, so it gets the diff against `HEAD` in the prompt instead of running git. Its findings come back with the mod's fix rules: the reviewer's tags are a hint, and the agent re-traces each finding before fixing it. A reviewer that fails or times out (10 minutes) is reported as failed, never as a clean review. It runs on your own Codex, Claude or Kiro account.

Holds and approvals live in the repository's git folder (`.git/triage-gate/`), so the tree stays clean. Any error inside the hook lets the commit through. Kiro is the exception when the hook can't start at all: it blocks a tool on any non-zero exit, so if `node` or the registered file is missing, every shell command is blocked until you run `uninstall-kiro` or delete `~/.kiro/hooks/triage-gate.json`.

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

### Kiro CLI

Kiro reads standalone hook files from `~/.kiro/hooks/`. From a clone of this repository:

```
node plugins/triage-hooks/dist/triage-hook.mjs install-kiro
```

It writes `~/.kiro/hooks/triage-gate.json`, a `PreToolUse` hook on the `shell` category, which Kiro loads at the next session start. Kiro reads no deny JSON, so in this mode a hold exits 2 with the reason on stderr, which Kiro shows the agent. On Windows Kiro runs every shell command through `execute_pwsh` and the hook through `cmd.exe`. `uninstall-kiro` removes the file. Run `install-kiro` from a clone, not from Claude Code's plugin cache: the cache keeps one folder per version, so the registered file would vanish on the next update; `install-kiro` warns when it is run from there.

## Next to the mod

The mod also has a pane, a toast when a review is recommended, and Jev's judgements with a key. This plugin has the hold, the approval and the review, as text.

## Development

`dist/triage-hook.mjs` is built from `src/` and the mod's own `shell.ts`, `blast.ts`, `verdict.ts` and `change.ts`, and committed so users need only Node:

```
bun run build
bun test
```

A test fails when `dist/` differs from a fresh build.
