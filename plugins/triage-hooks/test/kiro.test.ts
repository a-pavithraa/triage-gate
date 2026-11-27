import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { expect, test } from 'bun:test'

import { approvedIn } from '../src/approval'
import { decide } from '../src/decide'
import { installKiro, isVersionedCopy, uninstallKiro } from '../src/kiro'
import { lines, repo, wideChange, widelyUsed } from './repo'

const HOOK = resolve(import.meta.dir, '..', 'dist', 'triage-hook.mjs')
const NODE = spawnSync('node', ['-p', 'process.execPath'], { encoding: 'utf8' }).stdout.trim()
const kiro = (input: string) => spawnSync(NODE, [HOOK, '--kiro'], { encoding: 'utf8', input })
const payload = (tool: string, command: string, cwd: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { command, ...extra }, cwd })

function wide(base = 'src') {
  const r = repo()
  widelyUsed(r, base)
  wideChange(r, base)

  return r
}

test('a Kiro shell payload is judged and a hold exits 2 with the reason on stderr', () => {
  const r = wide()

  const ran = kiro(payload('execute_bash', 'git add -A && git commit -m wide', r.root))

  expect(ran.status).toBe(2)
  expect(ran.stderr).toContain('triage-gate held this commit')
  expect(ran.stdout).toBe('')
})

test('a Kiro PowerShell payload is parsed as PowerShell', async () => {
  const r = wide('sub')

  const decision = await decide(
    { tool_name: 'execute_pwsh', tool_input: { command: 'Set-Location sub; git add -A; git commit -m wide' }, cwd: r.root },
    approvedIn,
  )

  expect(decision.kind).toBe('hold')
  if (decision.kind !== 'hold') return
  expect(decision.subject.cwd).toEndWith('/sub')
})

test("the tool's own cwd overrides the session's", async () => {
  const r = wide()
  const elsewhere = mkdtempSync(join(tmpdir(), 'kiro-session-'))

  const decision = await decide(
    { tool_name: 'execute_pwsh', tool_input: { command: 'git add -A; git commit -m wide', cwd: r.root }, cwd: elsewhere },
    approvedIn,
  )

  expect(decision.kind).toBe('hold')
})

test('a passing call prints nothing in Kiro mode', () => {
  const r = repo()
  r.write('README.md', 'start\n')
  r.commit('start')
  r.write('src/A.ts', lines(20))

  for (const ran of [kiro(payload('execute_pwsh', 'git add -A; git commit -m small', r.root)), kiro(payload('execute_pwsh', 'git status', r.root))]) {
    expect(ran.status).toBe(0)
    expect(ran.stdout).toBe('')
    expect(ran.stderr).toBe('')
  }
})

test('install-kiro writes one file and is idempotent; uninstall removes only it', () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'kiro-home-')), 'hooks')
  const hookPath = 'D:/tools/triage-hook.mjs'

  expect(installKiro(dir, hookPath)).toBe('added')
  writeFileSync(join(dir, 'mine.json'), '{"version":"v1","hooks":[]}')
  const once = readFileSync(join(dir, 'triage-gate.json'), 'utf8')

  expect(JSON.parse(once)).toEqual({
    version: 'v1',
    hooks: [
      {
        name: 'triage-gate',
        trigger: 'PreToolUse',
        matcher: 'shell',
        action: { type: 'command', command: `node "${hookPath}" --kiro` },
        timeout: 30,
      },
    ],
  })
  expect(installKiro(dir, hookPath)).toBe('already there')
  expect(readFileSync(join(dir, 'triage-gate.json'), 'utf8')).toBe(once)
  expect(uninstallKiro(dir)).toBe('removed')
  expect(readdirSync(dir)).toEqual(['mine.json'])
  expect(existsSync(join(dir, 'triage-gate.json'))).toBe(false)
  expect(uninstallKiro(dir)).toBe('not there')
})

test('a hook path inside the versioned plugin cache is recognised, so install can warn', () => {
  expect(isVersionedCopy('C:/Users/u/.claude/plugins/cache/triage-gate/triage-hooks/0.4.0/dist/triage-hook.mjs')).toBe(true)
  expect(isVersionedCopy('/home/u/.claude/plugins/cache/triage-gate/triage-hooks/0.4.0/dist/triage-hook.mjs')).toBe(true)
  expect(isVersionedCopy('D:/triage-gate/plugins/triage-hooks/dist/triage-hook.mjs')).toBe(false)
})
