# triage-gate

Holds a risky commit an agent is about to make until you have looked at it.

| Plugin | Kind | In one line |
|---|---|---|
| [triage-gate](plugins/triage-gate) | mod | Scores the change before Claude commits, and holds it in a pane you approve from |
| [triage-hooks](plugins/triage-hooks) | hooks | The same score and hold as plain command hooks, for Claude Code without mods, Codex and Kiro CLI; you approve from your terminal |

A **mod** is a Claude Code plugin that runs code inside Claude Code and can show you panes, bands, buttons and toasts. **hooks** are plain command hooks, which work on builds without mods. In Claude Code, install one of the two, not both. triage-gate moved here from [claude-mods](https://github.com/a-pavithraa/claude-mods) with its history.

## Install

You need:

- A Claude Code build with mods (tested on 2.1.296; the mod API is early access and can change).
- Git.
- Optional: the Codex CLI, for `/gate codex`.

From the root of a clone:

```
claude plugin marketplace add .
claude plugin install triage-gate@triage-gate
```

If you installed it from claude-mods before, remove that copy first: `claude plugin uninstall triage-gate@my-mods`. With both installed, every commit is judged twice.

Sessions run an installed copy, so after editing the plugin, bump its version in `plugin.json`, then run `claude plugin marketplace update triage-gate` and `claude plugin update triage-gate@triage-gate`, and start a new session.

## What it does

Before Claude commits, it scores the change and picks one of three verdicts:

- **No review trigger:** the commit goes through. This does not mean the change is safe.
- **Review recommended:** the commit goes through, and a toast says why you should read it.
- **Hold:** the commit is blocked until you approve it.

The score looks at size, how many files depend on the changed ones, and sensitive paths (auth, secrets, `.env` ...). With a TypeSafe key, the Jev model also checks for security, data, money, concurrency and API risks.

<img src="media/triage-gate-hold.png" alt="Triage pane holding a 13-file rename: why, files to read first, a Codex review and where Jev looked" width="480">

A two-line change is held too when Jev judges it likely to touch security, and it names the line:

![Terminal: Claude lets admin sessions skip the expiry check, and triage-gate holds the commit](media/triage-gate-security.png)

**How to use it:**

- `/gate` checks the current change and opens the Triage pane: the verdict, why, and which files to read first.
- `/gate approve` approves the change and puts the commit request back in your prompt box.
- `/gate details` prints everything as text.
- `/gate codex` asks Codex for a review of the changed files.

**Setup:** `claude plugin configure triage-gate@triage-gate` to add a TypeSafe key (optional). Without one, it uses the local checks only.

**Data:** with a key, each check sends file paths and up to 60k characters of the diff to TypeSafe. Codex runs only when you ask.

**Why a mod:** it has to stop the commit, and the pane and buttons are how you review and approve.

## Development

```
claude plugin validate plugins/triage-gate
claude plugin test plugins/triage-gate
claude plugin validate .
```

[HANDOFF.md](HANDOFF.md) covers current state and decisions. [API-LESSONS.md](API-LESSONS.md) holds lessons about the mod API. The shell parsing in `hooks/shell.ts` is adapted from [prismantis](https://github.com/NahumLitvin/prismantis) (MIT).
