import { expect, test } from 'bun:test'

import { decide } from '../src/decide'
import { lines, repo, wideChange, widelyUsed } from './repo'

const none = async () => [] as string[]
const bash = (command: string, cwd: string) => ({ tool_name: 'Bash', tool_input: { command }, cwd })

test('a small commit is not held', async () => {
  const r = repo()
  r.write('README.md', 'start\n')
  r.commit('start')
  r.write('src/A.ts', lines(20))

  const decision = await decide(bash('git add -A && git commit -m small', r.root), none)

  expect(decision).toMatchObject({ kind: 'pass', verdict: 'pass' })
})

test('a wide commit is held with the reasons', async () => {
  const r = repo()
  widelyUsed(r)
  wideChange(r)

  const decision = await decide(bash('git add -A && git commit -m wide', r.root), none)

  expect(decision.kind).toBe('hold')
  if (decision.kind !== 'hold') return
  expect(decision.reason).toContain('lines changed')
  expect(decision.reason).toContain('is used by 10 other files')
  expect(decision.reason).toContain('Do not retry')
})

test('the commit in a chained line is judged in its folder, not its message', async () => {
  const r = repo()
  widelyUsed(r, 'sub')
  wideChange(r, 'sub')

  const decision = await decide(bash('cd sub && git add -A && git commit -m "fix git commit parsing"', r.root), none)

  expect(decision.kind).toBe('hold')
  if (decision.kind !== 'hold') return
  expect(decision.subject.cwd).toEndWith('/sub')
})

test('a repository with no commits is judged', async () => {
  const r = repo()

  for (let at = 0; at < 12; at++) {
    r.write(`src/F${at}.java`, lines(40, `f${at}`))
  }

  const decision = await decide(bash('git add -A && git commit -m first', r.root), none)

  expect(decision).toMatchObject({ kind: 'pass', verdict: 'read' })
  if (decision.kind !== 'pass') return
  expect(decision.reasons).toContain('480 lines changed')
})

test('an approved fingerprint passes', async () => {
  const r = repo()
  widelyUsed(r)
  wideChange(r)
  const command = bash('git add -A && git commit -m wide', r.root)
  const held = await decide(command, none)

  expect(held.kind).toBe('hold')
  if (held.kind !== 'hold') return
  expect(await decide(command, async () => [held.fingerprint])).toMatchObject({ kind: 'pass', verdict: 'hold' })
})

test('other commands and other tools are never judged', async () => {
  const r = repo()
  widelyUsed(r)
  wideChange(r)

  expect(await decide(bash('git status', r.root), none)).toEqual({ kind: 'none' })
  expect(await decide(bash('./mvnw verify', r.root), none)).toEqual({ kind: 'none' })
  expect(await decide({ tool_name: 'Edit', tool_input: { command: 'git commit -m x' }, cwd: r.root }, none)).toEqual({
    kind: 'none',
  })
})
