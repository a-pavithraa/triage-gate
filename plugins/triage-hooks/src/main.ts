import { homedir } from 'node:os'
import { resolve } from 'node:path'

import { approve, approvedIn } from './approval'
import { codexHooksFile, installCodex, uninstallCodex } from './codex'
import { decide } from './decide'
import type { Payload } from './decide'
import { nodeSpawn, onPath, reviewerOf, runReview } from './review'

const USAGE = `triage-hook: holds a risky git commit an agent is about to make.
  (no argument)  run as a PreToolUse hook: reads the payload on stdin
  approve        let the held change through, run in the repository from your own terminal
  review [focus] review the held change in a fresh codex or claude run (TRIAGE_REVIEWER picks one)
  install-codex  add this hook to Codex's hooks.json ($CODEX_HOME or ~/.codex)
  uninstall-codex  remove it again`

const thisFile = () => resolve(process.argv[1] ?? 'triage-hook.mjs').replace(/\\/g, '/')

async function stdinText() {
  const chunks: Buffer[] = []

  for await (const chunk of process.stdin) chunks.push(chunk as Buffer)

  return Buffer.concat(chunks).toString('utf8')
}

const denied = (reason: string) =>
  JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } })

/** Any failure lets the call through with no output: the gate must never be why an agent can't work. */
async function hook() {
  try {
    const decision = await decide(JSON.parse(await stdinText()) as Payload, approvedIn)

    if (decision.kind === 'hold' || decision.kind === 'refuse') {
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

if (verb === undefined) {
  await hook()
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
} else {
  process.stderr.write(`${USAGE}\n`)
  process.exitCode = 1
}
