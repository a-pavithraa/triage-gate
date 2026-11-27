import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { expect, test } from 'bun:test'

import { lines, repo, wideChange, widelyUsed } from './repo'

const PLUGIN = resolve(import.meta.dir, '..')
const HOOK = join(PLUGIN, 'dist', 'triage-hook.mjs')

const NODE = spawnSync('node', ['-p', 'process.execPath'], { encoding: 'utf8' }).stdout.trim()

const run = (args: string[], options: { cwd?: string; input?: string; env?: NodeJS.ProcessEnv } = {}) =>
  spawnSync(NODE, [HOOK, ...args], { encoding: 'utf8', ...options })

const payload = (command: string, cwd: string) => JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd })

test('a held commit prints the deny JSON and exits 0', () => {
  const r = repo()
  widelyUsed(r)
  wideChange(r)

  const ran = run([], { input: payload('git add -A && git commit -m wide', r.root) })

  expect(ran.status).toBe(0)
  const out = JSON.parse(ran.stdout).hookSpecificOutput
  expect(out.hookEventName).toBe('PreToolUse')
  expect(out.permissionDecision).toBe('deny')
  expect(out.permissionDecisionReason).toContain('triage-hook.mjs" approve')
  expect(out.permissionDecisionReason).toContain('triage-hook.mjs" review')
})

test('a passing commit prints nothing', () => {
  const r = repo()
  r.write('README.md', 'start\n')
  r.commit('start')
  r.write('src/A.ts', lines(20))

  const ran = run([], { input: payload('git add -A && git commit -m small', r.root) })

  expect(ran.status).toBe(0)
  expect(ran.stdout).toBe('')
})

test('bad stdin, a folder that is not a repo, or no git print nothing and exit 0', () => {
  const r = repo()
  widelyUsed(r)
  wideChange(r)
  const outside = mkdtempSync(join(tmpdir(), 'not-a-repo-'))

  for (const ran of [
    run([], { input: '{ not json' }),
    run([], { input: payload('git commit -am x', outside) }),
    run([], { input: payload('git add -A && git commit -m wide', r.root), env: { ...process.env, PATH: '' } }),
  ]) {
    expect(ran.status).toBe(0)
    expect(ran.stdout).toBe('')
  }
})

test('approve prints what it approved', () => {
  const r = repo()
  widelyUsed(r)
  wideChange(r)
  run([], { input: payload('git add -A && git commit -m wide', r.root) })

  const ran = run(['approve'], { cwd: r.root })

  expect(ran.status).toBe(0)
  expect(ran.stdout).toContain('is used by 10 other files')
  expect(run([], { input: payload('git add -A && git commit -m wide', r.root) }).stdout).toBe('')
})

test('dist matches a fresh build', () => {
  const fresh = join(mkdtempSync(join(tmpdir(), 'triage-build-')), 'triage-hook.mjs')
  const built = spawnSync('bun', ['build', 'src/main.ts', '--target=node', '--format=esm', '--outfile', fresh], {
    cwd: PLUGIN,
    encoding: 'utf8',
  })

  expect(built.status).toBe(0)
  expect(readFileSync(fresh, 'utf8')).toBe(readFileSync(HOOK, 'utf8'))
})
