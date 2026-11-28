import { spawn as spawnChild, spawnSync } from 'node:child_process'

import { GUIDE_CHARS, fixPrompt, parseReview, reviewPrompt } from '../../triage-gate/hooks/review'
import type { Triage } from '../../triage-gate/types'
import { lastHold } from './approval'
import { nodeGit } from './git'

/** `cannotRunGit`: the reviewer has no shell, so the prompt carries the change's diff. */
export type Reviewer = { name: 'Codex' | 'Claude' | 'Kiro'; argv: string[]; cannotRunGit?: true }
export type Spawn = (
  argv: string[],
  input: string,
  cwd: string,
  timeoutMs: number,
) => Promise<{ code: number | null; stdout: string; stderr: string; isTimedOut: boolean }>

const REVIEW_TIMEOUT_MS = 600_000
const DIFF_CHARS = 60_000
const KIRO_PROGRESS = /^\[tool\] /
const isWindows = process.platform === 'win32'

const REVIEWERS: Record<string, Reviewer> = {
  codex: { name: 'Codex', argv: ['codex', 'exec', 'review', '-'] },
  claude: {
    name: 'Claude',
    argv: ['claude', '-p', '--allowedTools', 'Read Grep Glob Bash(git diff:*) Bash(git status:*) Bash(git show:*) Bash(git log:*)'],
  },
  kiro: { name: 'Kiro', argv: ['kiro-cli', 'chat', '--no-interactive', '--trust-tools=fs_read,grep,glob'], cannotRunGit: true },
}

export const onPath = (cli: string) => spawnSync(isWindows ? 'where' : 'which', [cli], { stdio: 'ignore' }).status === 0

/**
 * A reviewer in a fresh process: TRIAGE_REVIEWER when set, else Codex, else Claude, else Kiro. A fresh context is what
 * matters. Kiro comes last because it gets no shell: trusting Kiro's shell tool would let it run any command.
 */
export function reviewerOf(env: Record<string, string | undefined>, installed: (cli: string) => boolean): Reviewer | undefined {
  const asked = env.TRIAGE_REVIEWER?.toLowerCase()

  if (asked !== undefined && REVIEWERS[asked] !== undefined) {
    return REVIEWERS[asked]
  }

  return ['codex', 'claude', 'kiro'].map(key => REVIEWERS[key]).find(one => one !== undefined && installed(one.argv[0] ?? ''))
}

/**
 * Runs `argv` with `input` on stdin; npm-installed CLIs on Windows are .cmd shims, so they go through cmd.exe. Killing
 * cmd.exe alone leaves the reviewer holding the output pipe open, so a timeout ends the whole process tree.
 */
export const nodeSpawn: Spawn = (argv, input, cwd, timeoutMs) =>
  new Promise(resolve => {
    const child = spawnChild(isWindows ? 'cmd.exe' : argv[0] ?? '', isWindows ? ['/d', '/c', ...argv] : argv.slice(1), { cwd })
    const said = { stdout: '', stderr: '' }
    let isTimedOut = false
    const timer = setTimeout(() => {
      isTimedOut = true

      if (isWindows && child.pid !== undefined) {
        spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
      } else {
        child.kill()
      }
    }, timeoutMs)

    child.stdout.on('data', chunk => (said.stdout += String(chunk)))
    child.stderr.on('data', chunk => (said.stderr += String(chunk)))
    child.on('error', error => {
      clearTimeout(timer)
      resolve({ code: null, stdout: said.stdout, stderr: `${said.stderr}${error.message}`, isTimedOut })
    })
    child.on('close', code => {
      clearTimeout(timer)
      resolve({ code, ...said, isTimedOut })
    })
    child.stdin.end(input)
  })

async function diffFor(cwd: string) {
  const diff = (await nodeGit()(['diff', 'HEAD'], { cwd })) ?? ''
  const cut = diff.length > DIFF_CHARS ? `${diff.slice(0, DIFF_CHARS)}\n[diff cut at ${DIFF_CHARS} characters]` : diff

  return `\n\nYou cannot run git, so here is the uncommitted diff against HEAD. Files git does not track yet are not in it: read those whole.\n${cut}`
}

/** Reviews the last hold the way `/gate codex` does: the mod's prompt, REVIEW.md as committed, then its fix prompt. */
export async function runReview(cwd: string, focus: string, reviewer: Reviewer | undefined, spawn: Spawn): Promise<string> {
  const held = await lastHold(cwd)

  if (held?.blast === undefined) {
    return 'Nothing is held in this repository. Ask the agent to commit again so the change is judged first.'
  }

  if (reviewer === undefined) {
    return 'No reviewer found. Install the Codex CLI, Claude Code or Kiro CLI, or set TRIAGE_REVIEWER to codex, claude or kiro.'
  }

  const at = held.subject.cwd ?? cwd
  const guide = (await nodeGit()(['show', 'HEAD:REVIEW.md'], { cwd: at }))?.trim()
  const judged: Triage = { ...held, verdict: 'hold', points: 0, jev: { status: 'off' }, isPatchCut: false }
  const prompt = reviewPrompt(judged, focus, { asks: [], ...(guide ? { guide: guide.slice(0, GUIDE_CHARS) } : {}) })
  const diff = reviewer.cannotRunGit ? await diffFor(at) : ''
  const ran = await spawn(reviewer.argv, `${prompt}${diff}`, at, REVIEW_TIMEOUT_MS)

  if (ran.isTimedOut || ran.code !== 0) {
    const why = ran.isTimedOut
      ? 'timed out after 10 minutes'
      : `exited with ${ran.code ?? 'no code'}: ${ran.stderr.trim().split(/\r?\n/).pop() ?? ''}`

    return `The review did not run: ${reviewer.name} ${why}. This is not a clean review; tell the user.`
  }

  const said = ran.stdout
    .split(/\r?\n/)
    .filter(line => !KIRO_PROGRESS.test(line))
    .join('\n')
  const { summary, findings } = parseReview(said)

  return findings.length === 0
    ? `${reviewer.name} reviewed the change and found no issues.\n${summary}`.trim()
    : `${summary}\n\n${fixPrompt(findings, reviewer.name)}`.trim()
}
