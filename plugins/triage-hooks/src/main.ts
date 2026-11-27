import { approve, approvedIn } from './approval'
import { decide } from './decide'
import type { Payload } from './decide'

const USAGE = `triage-hook: holds a risky git commit an agent is about to make.
  (no argument)  run as a PreToolUse hook: reads the payload on stdin
  approve        let the held change through, run in the repository from your own terminal`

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
} else {
  process.stderr.write(`${USAGE}\n`)
  process.exitCode = 1
}
