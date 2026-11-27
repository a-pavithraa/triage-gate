import { resolve } from 'node:path'

import { blastOf } from '../../triage-gate/hooks/blast'
import { changeOf, fingerprintOf, withUsers } from '../../triage-gate/hooks/change'
import { commitIn } from '../../triage-gate/hooks/shell'
import { verdictOf } from '../../triage-gate/hooks/verdict'
import type { Subject, Verdict } from '../../triage-gate/types'
import { SELF_APPROVAL, recordHold } from './approval'
import { nodeGit, readText } from './git'

export type Payload = { tool_name?: string; tool_input?: { command?: unknown; cwd?: unknown }; cwd?: string }

export type Decision =
  | { kind: 'none' }
  | { kind: 'pass'; verdict: Verdict; reasons: string[] }
  | { kind: 'hold'; reason: string; fingerprint: string; subject: Subject; reasons: string[] }
  | { kind: 'refuse'; reason: string }

/** Whether each shell tool's commands parse as POSIX: Claude Code and Codex name theirs Bash and PowerShell, Kiro execute_bash and execute_pwsh. */
const SHELLS: Record<string, boolean> = { Bash: true, PowerShell: false, execute_bash: true, execute_pwsh: false }

const SELF_APPROVAL_TEXT =
  "Approving a held commit is the user's call, from their own terminal. Tell the user the commit is held and why."

export const HOLD_TEXT = (reasons: string[], approveCommand: string, reviewCommand: string) =>
  `triage-gate held this commit for human review. Why: ${reasons.join('; ')}. Do not retry the commit or work around this hold. Before the user approves, run ${reviewCommand} (in the background if your tool allows it) and show them its findings. Tell the user: they can read the change, and run ${approveCommand} in their own terminal to let this exact change through.`

/** How the user runs this file to approve: the bundled script's own path, with slashes every shell reads the same. */
export const commandFor = (verb: string) => `node "${(process.argv[1] ?? 'triage-hook.mjs').replace(/\\/g, '/')}" ${verb}`

/** Judges a PreToolUse payload: only a shell call that commits is scored, with the mod's own parsing and points. */
export async function decide(payload: Payload, approvedIn: (cwd: string) => Promise<string[]>): Promise<Decision> {
  const isPosix = SHELLS[payload.tool_name ?? '']
  const command = payload.tool_input?.command

  if (isPosix === undefined || typeof command !== 'string') {
    return { kind: 'none' }
  }

  if (SELF_APPROVAL.test(command)) {
    return { kind: 'refuse', reason: SELF_APPROVAL_TEXT }
  }

  const toolCwd = payload.tool_input?.cwd
  const cwd = typeof toolCwd === 'string' && toolCwd !== '' ? resolve(payload.cwd ?? '.', toolCwd) : payload.cwd
  const commit = commitIn(command, isPosix, cwd)

  if (commit === undefined) {
    return { kind: 'none' }
  }

  const git = nodeGit()
  const change = await changeOf(git, readText, commit.scope, commit.cwd, commit.paths)

  if (change === undefined || (change.tracked.length === 0 && change.untracked.length === 0)) {
    return { kind: 'none' }
  }

  const files = await withUsers(git, [...change.tracked, ...change.untracked.map(({ file }) => file)], commit.cwd)
  const blast = blastOf(files)
  const { verdict, reasons } = verdictOf(blast, { status: 'off' })

  if (verdict !== 'hold') {
    return { kind: 'pass', verdict, reasons }
  }

  const fingerprint = await fingerprintOf(git, change, commit.cwd)

  if ((await approvedIn(commit.cwd ?? '.')).includes(fingerprint)) {
    return { kind: 'pass', verdict, reasons }
  }

  const subject: Subject = {
    scope: commit.scope,
    ...(commit.cwd === undefined ? {} : { cwd: commit.cwd }),
    ...(commit.paths === undefined ? {} : { paths: commit.paths }),
  }

  await recordHold(commit.cwd ?? '.', { fingerprint, subject, reasons, blast })

  return { kind: 'hold', reason: HOLD_TEXT(reasons, commandFor('approve'), commandFor('review')), fingerprint, subject, reasons }
}
