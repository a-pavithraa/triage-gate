import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, test } from 'bun:test'

import { approvedIn } from '../src/approval'
import { decide } from '../src/decide'
import { nodeSpawn, reviewerOf, runReview } from '../src/review'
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

test('kiro-cli is the last choice, and TRIAGE_REVIEWER=kiro picks it', () => {
  const all = (cli: string) => ['codex', 'claude', 'kiro-cli'].includes(cli)

  expect(reviewerOf({}, all)?.name).toBe('Codex')
  expect(reviewerOf({}, cli => cli === 'kiro-cli')?.name).toBe('Kiro')
  expect(reviewerOf({ TRIAGE_REVIEWER: 'kiro' }, all)?.name).toBe('Kiro')
})

test('Kiro runs headless with read-only tools and no shell', () => {
  expect(reviewerOf({}, cli => cli === 'kiro-cli')?.argv).toEqual(['kiro-cli', 'chat', '--no-interactive', '--trust-tools=fs_read,grep,glob'])
})

test("Kiro, which cannot run git, gets the held change's diff in the prompt; Codex does not", async () => {
  const r = await held()
  const kiro = spawnAnswering({ stdout: 'Looks fine.\nReview comments:\n' })
  const codex = spawnAnswering({ stdout: 'Looks fine.\nReview comments:\n' })

  await runReview(r.root, '', reviewerOf({}, cli => cli === 'kiro-cli'), kiro.spawn)
  await runReview(r.root, '', CODEX, codex.spawn)

  expect(kiro.seen[0]?.input).toContain('diff --git a/src/core/Money.java')
  expect(codex.seen[0]?.input).not.toContain('diff --git')
})

test("Kiro's tool progress lines are left out of the review", async () => {
  const r = await held()
  const { spawn } = spawnAnswering({
    stdout: '[tool] Reading Money.java:1\n[tool] status: Completed\nOne bug.\nReview comments:\n- [P1] Money loses cents — src/core/Money.java:2\n  Rounds down.\n',
  })

  const text = await runReview(r.root, '', reviewerOf({}, cli => cli === 'kiro-cli'), spawn)

  expect(text).toStartWith('One bug.')
  expect(text).toContain('Kiro reviewed the uncommitted change')
  expect(text).not.toContain('[tool]')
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

test('a reviewer that outlives the timeout is stopped and reported as timed out', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sleeper-'))
  const sleeper = join(dir, 'sleeper.cjs')
  writeFileSync(sleeper, 'setTimeout(() => {}, 20000)\n')
  const startedAt = Date.now()

  const ran = await nodeSpawn(['node', sleeper], '', dir, 500)

  expect(ran.isTimedOut).toBe(true)
  expect(Date.now() - startedAt).toBeLessThan(8000)
}, 30000)
