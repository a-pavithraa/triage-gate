# triage-gate handoff (2026-11-27)

What it does for a user is in [README.md](README.md); mod API lessons are in [API-LESSONS.md](API-LESSONS.md). This file holds state, decisions and open work. Moved from claude-mods on 2026-11-27 with the plugin's history; notes there before that date cover the other mods too.

## Next action

Add a command-hook version for Claude Code builds without mods and for Codex: the same blast score and the hold, with approval from your own terminal. Plan first.

## State

| Plugin | Version | Tests | Verified live? |
|---|---|---|---|
| `triage-gate` | 0.10.2 | 88 | Partly: 0.1.0 made a real Jev call and held, and a Codex run finished (2026-10-10); 0.9.0's "which hunk" questions checked against the live API (2026-10-13); 0.9.1 compared on 1.13 and 1.14 live (2026-10-16); 0.10.0's review prompt replayed against 0.9.2 on 8 past PRs with `eval/replay.ts` (2026-11-26). Its fix prompt and REVIEW.md reading are tested only in the suite |

- **Approve and the fingerprint (0.8.4):** approving a hold says "Approved. Ask Claude to run the commit again."; a stale assessment offers Refresh assessment instead of Approve. Approving (pane or `/gate approve`) re-fingerprints the change first and refuses when it moved on; the pane approves only the assessment it drew. The fingerprint is the paths and blobs the commit would take (`git diff --raw` plus `hash-object` for files git left unhashed), so an approval carries over from the tree with new files to the same change staged.
- **Signals with a where (0.9.0):** `hooks/hunks.ts` tags each hunk of the patch Jev reads (`H01| @@ ...`, diff order, at most 254) with its file and first changed line. The request adds a choice over the tags per risk signal and for readability; `placeOf` sums weight per file (named at ≥0.4) and gives the top hunk's line when it holds more than half the file's share. One `flagsOf` drives the points, the Why lines, Start with (Jev-pointed files rank second, after sensitive paths) and the pane. Behaviour alone is never a flag; it fires only with no tests. "Mixes changes" names the groups (`groupsOf`: first two folders, narrowed). `/gate details` keeps the percentages.
- **Why hunks and these thresholds (live API, 2026-10-13):** TypeSafe bills input only, so no cap on candidates is needed; size order was dropped because Jev leans to the first option. Tuned on two diffs only.
- **Fan-in by import (0.9.0):** `usersQuery` greps import forms per language instead of the file stem as a word, and `countUsers` resolves relative TS/JS specs against the importer (`git grep --full-name`). Python, C, Rust and Ruby matches are counted unresolved.
- **Jev pinned (0.9.1):** a `jevModel` option (`jev-1.13.0` default, `jev-1.14.0`, `jev-latest`). Live on 2026-10-16, 1.14 against 1.13 on four commits: no signal crossed a threshold and no verdict changed. Switch the default to 1.14 after more diffs, before TypeSafe retires 1.13 (60 days' notice).
- **Approve fills the commit (0.9.0):** a hold stores Claude's commit command; approving puts "Run the commit again, unchanged" plus that command in the prompt box. A fill, not a submit: `$.prompt.submit` from `command.run` is refused, and pressing Enter keeps the person in charge.
- **Assumed, to verify live:** that the pane's Approve fills the prompt box (only the test engine has seen it); the folded pane on a real commit; whether 0.4 names too much or too little over more diffs; a real commit with the key set; the pane on desktop and narrow terminals; the streamed Codex review, timeout and size alert; `/guide`; whether Codex prints progress on stderr.

- **triage-hooks 0.1.0 (2026-11-27):** command-hook version for Claude Code without mods. `dist/triage-hook.mjs` bundles `src/` with the mod's `shell.ts`, `blast.ts`, `verdict.ts` and `change.ts` (0.10.1 moved the mod's git work there so both share it). Holds and approvals in `.git/triage-gate/`. Tests: `cd plugins/triage-hooks && bun test`. Seen live 2026-11-27 with `claude -p --plugin-dir plugins/triage-hooks` in a scratch repo: a 442-line, 12-file commit touching a class 10 files use was refused with the hold text; `approve` from a terminal, then the same commit went through. Claude Code shows the refusal as `PreToolUse:Bash hook error: <reason>`. 0.2.0 `install-codex`: seen live in Codex 0.170.0, which blocked the commit and showed the model the hold text; it writes to `$CODEX_HOME/hooks.json` when that is set. 0.3.0 `review`: seen live with both reviewers on a planted `Money.add` bug; Codex reported it as P2, Claude kept it to its summary because nothing calls `add`. No Kiro reviewer: its headless mode can run `git diff` only if the whole shell tool is trusted. 0.4.0 `install-kiro`: a probe on Kiro CLI 3.6.0 (Windows) showed every shell command arrives as `execute_pwsh` with `tool_input.command` and an optional `tool_input.cwd`, and hooks run under `cmd.exe /d /s /c`; live, Kiro blocked the commit on exit 2 and showed the hold text, then let it through after `approve`. Kiro's model remarked that the hold text "wasn't in the format I expect for hook instructions" but still did not retry.

## Decisions

- **The commit is found by parsing the shell command** (`hooks/shell.ts`, adapted from prismantis, MIT), so `cd`, `git -C`, `bash -c` and heredocs are handled. A plain commit is judged on what is staged; `commit -a` or named paths on tracked changes; a command that also runs `git add` on what was staged plus the added paths (`-A` or no paths: the whole tree; `-u`: tracked changes; `-p`, `-i`, `-e`, `--pathspec-from-file`, or an add from another folder: the whole tree). Staged files are passed as `:/<path>` so a commit run from a subfolder still finds them.
- **Points:** the total drives the verdict but is never shown; points are capped per kind (size 3, reach 2, Jev risk 2, Jev quality 2; hold at 5), so Jev topic noise alone cannot hold a small change. Jev security ≥0.7 holds whatever the size. Any error in the gate lets the commit through.
- **The pane** lives in `hooks/pane.tsx` as a pure view; `register.tsx` reads state and passes data and callbacks in.
- **Codex review:** `codex exec review -` with instructions on stdin: the flagged files then the largest (15 at most), the triage's reasons, an optional focus, at most 5 findings in a fixed shape, the user's last three prompts, and a six-line brief Claude writes through `$.model.fork`. `--uncommitted` cannot be combined with a prompt. Streams through `$.process.spawn`; the 10-minute timeout fires even when Codex prints nothing.
- **Why its own repo (2026-11-27):** the gate decides how much one person reads before a commit lands, so it installs per user, not per project; it was considered for the Spring Boot team harness and kept out for that reason. A command-hook version for tools without the mod API belongs next to the mod so both share one set of thresholds.

## Gotchas

- Before you test an edit: a directory marketplace is read in place, so an edit takes effect at the next session start or `/reload-plugins`.
- Before you set the key: set it with `claude plugin configure triage-gate@triage-gate`, never in chat or the settings.json `env` block. It falls back to `TYPESAFE_API_KEY`. With a key, every commit Claude makes posts up to 60k characters of diff to api.typesafe.ai.

## Later

- Per-repo always-hold paths, if the sensitive-path guess is noisy.
- Focused tests (candidates through code relationships, optionally ranked by Jev, full suite still required).
- A CI job running validate and test.
