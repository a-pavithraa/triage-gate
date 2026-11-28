import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

import { approve, approvedIn } from './approval'
import { codexHooksFile, installCodex, uninstallCodex } from './codex'
import { decide } from './decide'
import type { Payload } from './decide'
import { VERSIONED_COPY_WARNING, installKiro, isVersionedCopy, kiroHooksDir, uninstallKiro } from './kiro'
import { nodeSpawn, onPath, reviewerOf, runReview } from './review'

const USAGE = `triage-hook: holds a risky git commit an agent is about to make.
  (no argument)  run as a PreToolUse hook: reads the payload on stdin
  approve        let the held change through, run in the repository from your own terminal
  review [focus] review the held change in a fresh codex, claude or kiro-cli run (TRIAGE_REVIEWER picks one)
  install-codex  add this hook to Codex's hooks.json ($CODEX_HOME or ~/.codex)
  uninstall-codex  remove it again
  install-kiro   write ~/.kiro/hooks/triage-gate.json
  uninstall-kiro remove it again
  --kiro         run as a Kiro PreToolUse hook: a hold exits 2 with the reason on stderr`

const thisFile = () => resolve(process.argv[1] ?? 'triage-hook.mjs').replace(/\\/g, '/')

async function stdinText() {
  const chunks: Buffer[] = []

  for await (const chunk of process.stdin) chunks.push(chunk as Buffer)

  return Buffer.concat(chunks).toString('utf8')
}

const denied = (reason: string) =>
  JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } })

/**
 * Any failure lets the call through with no output: the gate must never be why an agent can't work. Kiro reads no deny
 * JSON: a non-zero exit blocks the tool and stderr goes to the agent, while anything on stdout joins its context.
 */
async function hook(isKiro: boolean) {
  try {
    const decision = await decide(JSON.parse(await stdinText()) as Payload, approvedIn)

    if (decision.kind !== 'hold' && decision.kind !== 'refuse') {
      return
    }

    if (isKiro) {
      process.stderr.write(decision.reason)
      process.exitCode = 2
    } else {
      process.stdout.write(denied(decision.reason))
    }
  } catch {
    process.exitCode = 0
  }
}

async function approveHere() {
  const approved = await approve(process.cwd())

  if (approved.ok) {
    process.stdout.write(`Approved for this exact change: ${approved.reasons.join('; ')}.\nAsk the agent to run the commit again.\n`)
  } else {
    process.stderr.write(`${approved.why}\n`)
    process.exitCode = 1
  }
}

const [verb] = process.argv.slice(2)

if (verb === undefined || verb === '--kiro') {
  await hook(verb === '--kiro')
} else if (verb === 'approve') {
  await approveHere()
} else if (verb === 'review') {
  const focus = process.argv.slice(3).join(' ')
  process.stdout.write(`${await runReview(process.cwd(), focus, reviewerOf(process.env, onPath), nodeSpawn)}\n`)
} else if (verb === 'install-codex') {
  const file = codexHooksFile(process.env, homedir())
  const done = installCodex(file, thisFile())
  process.stdout.write(
    done === 'added'
      ? `Added to ${file}. In Codex, run /hooks and trust it; Codex asks again after each update of this plugin.\n`
      : `Already in ${file}.\n`,
  )
} else if (verb === 'uninstall-codex') {
  const file = codexHooksFile(process.env, homedir())
  process.stdout.write(uninstallCodex(file, thisFile()) === 'removed' ? `Removed from ${file}.\n` : `Not in ${file}.\n`)
} else if (verb === 'install-kiro') {
  const dir = kiroHooksDir(homedir())
  process.stdout.write(`${installKiro(dir, thisFile()) === 'added' ? 'Added' : 'Already'} ${join(dir, 'triage-gate.json')}. Kiro loads it at the next session start.\n`)

  if (isVersionedCopy(thisFile())) {
    process.stderr.write(`${VERSIONED_COPY_WARNING}\n`)
  }
} else if (verb === 'uninstall-kiro') {
  const dir = kiroHooksDir(homedir())
  process.stdout.write(uninstallKiro(dir) === 'removed' ? `Removed ${join(dir, 'triage-gate.json')}.\n` : `Not installed in ${dir}.\n`)
} else {
  process.stderr.write(`${USAGE}\n`)
  process.exitCode = 1
}
