import { expect, test } from 'bun:test'

import { approvedIn } from '../src/approval'
import { decide } from '../src/decide'
import { reviewerOf, runReview } from '../src/review'
import type { Spawn } from '../src/review'
import { repo, wideChange, widelyUsed } from './repo'

const bash = (command: string, cwd: string) => ({ tool_name: 'Bash', tool_input: { command }, cwd })
const CODEX = reviewerOf({}, cli => cli === 'codex')

function spawnAnswering(answer: Partial<Awaited<ReturnType<Spawn>>>) {
  const seen: { argv: string[]; input: string }[] = []
  const spawn: Spawn = async (argv, input) => {
    seen.push({ argv, input })

    return { code: 0, stdout: '', stderr: '', isTimedOut: false, ...answer }
  }

  return { spawn, seen }
}

async function held() {
  const r = repo()
  r.write('REVIEW.md', 'RULE: committed\n')
  widelyUsed(r)
  wideChange(r)
  r.write('REVIEW.md', 'RULE: edited\n')
  expect((await decide(bash('git add -A && git commit -m wide', r.root), approvedIn)).kind).toBe('hold')

  return r
}

test('codex is preferred, then claude, and TRIAGE_REVIEWER overrides', () => {
  const both = (cli: string) => cli === 'codex' || cli === 'claude'

  expect(reviewerOf({}, both)?.name).toBe('Codex')
  expect(reviewerOf({}, cli => cli === 'claude')?.name).toBe('Claude')
  expect(reviewerOf({ TRIAGE_REVIEWER: 'claude' }, both)?.name).toBe('Claude')
  expect(reviewerOf({}, () => false)).toBeUndefined()
})

test('the prompt carries REVIEW.md from HEAD, not the working copy', async () => {
  const r = await held()
  const { spawn, seen } = spawnAnswering({ stdout: 'Looks fine.\nReview comments:\n' })

  await runReview(r.root, '', CODEX, spawn)

  expect(seen[0]?.input).toContain('RULE: committed')
  expect(seen[0]?.input).not.toContain('RULE: edited')
  expect(seen[0]?.input).toContain('src/core/Money.java')
})

test('findings come back as the fix prompt naming the reviewer', async () => {
  const r = await held()
  const { spawn } = spawnAnswering({ stdout: 'One bug.\nReview comments:\n- [P1] Money loses cents — src/core/Money.java:2\n  Rounds down.\n' })

  const text = await runReview(r.root, '', CODEX, spawn)

  expect(text).toContain('Codex reviewed the uncommitted change')
  expect(text).toContain('Money loses cents')
})

test('a failed or timed-out reviewer is reported as failed', async () => {
  const r = await held()

  expect(await runReview(r.root, '', CODEX, spawnAnswering({ code: 1, stderr: 'quota' }).spawn)).toStartWith('The review did not run:')
  expect(await runReview(r.root, '', CODEX, spawnAnswering({ code: null, isTimedOut: true }).spawn)).toStartWith(
    'The review did not run:',
  )
})

test('no reviewer installed says how to set one', async () => {
  const r = await held()

  expect(await runReview(r.root, '', undefined, spawnAnswering({}).spawn)).toContain('TRIAGE_REVIEWER')
})
