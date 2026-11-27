import { appendFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, test } from 'bun:test'

import { approve, approvedIn } from '../src/approval'
import { decide } from '../src/decide'
import { repo, wideChange, widelyUsed } from './repo'

const bash = (command: string, cwd: string) => ({ tool_name: 'Bash', tool_input: { command }, cwd })

function heldRepo() {
  const r = repo()
  widelyUsed(r)
  wideChange(r)

  return { r, commit: bash('git add -A && git commit -m wide', r.root) }
}

test('approve lets the same change through once it is held', async () => {
  const { r, commit } = heldRepo()

  expect((await decide(commit, approvedIn)).kind).toBe('hold')
  expect(await approve(r.root)).toMatchObject({ ok: true })
  expect(await decide(commit, approvedIn)).toMatchObject({ kind: 'pass', verdict: 'hold' })
})

test('an edit after approval holds again, also to a file already modified', async () => {
  const { r, commit } = heldRepo()

  await decide(commit, approvedIn)
  await approve(r.root)
  appendFileSync(join(r.root, 'src/core/Money.java'), '// one more line\n')

  expect((await decide(commit, approvedIn)).kind).toBe('hold')
})

test('approve refuses when the change moved on since the hold', async () => {
  const { r, commit } = heldRepo()

  await decide(commit, approvedIn)
  appendFileSync(join(r.root, 'src/core/Money.java'), '// edited after the hold\n')

  expect(await approve(r.root)).toEqual({
    ok: false,
    why: 'The change has been edited since it was held. Ask the agent to commit again so it is judged again.',
  })
})

test('the agent cannot approve through Bash or PowerShell', async () => {
  const { r } = heldRepo()

  for (const command of [
    'node "C:/x/triage-hook.mjs" approve',
    'echo abc >> .git/triage-gate/approved',
    'git status; node dist/triage-hook.mjs approve',
  ]) {
    expect((await decide(bash(command, r.root), approvedIn)).kind).toBe('refuse')
    expect((await decide({ tool_name: 'PowerShell', tool_input: { command }, cwd: r.root }, approvedIn)).kind).toBe('refuse')
  }
})
