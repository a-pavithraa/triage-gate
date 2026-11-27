import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, test } from 'bun:test'

import { codexHooksFile, installCodex, uninstallCodex } from '../src/codex'

const HOOK = 'D:/tools/triage-gate/plugins/triage-hooks/dist/triage-hook.mjs'
const file = () => join(mkdtempSync(join(tmpdir(), 'codex-home-')), 'hooks.json')
const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'))

const OTHERS = {
  hooks: {
    PreToolUse: [{ matcher: '^apply_patch$', hooks: [{ type: 'command', command: 'python3 policy.py' }] }],
    SessionStart: [{ hooks: [{ type: 'command', command: 'echo hi' }] }],
  },
  note: 'kept',
}

test('install adds one entry and keeps the others', () => {
  const path = file()
  writeFileSync(path, JSON.stringify(OTHERS))

  expect(installCodex(path, HOOK)).toBe('added')

  const after = json(path)
  expect(after.note).toBe('kept')
  expect(after.hooks.SessionStart).toEqual(OTHERS.hooks.SessionStart)
  expect(after.hooks.PreToolUse).toHaveLength(2)
  expect(after.hooks.PreToolUse[0]).toEqual(OTHERS.hooks.PreToolUse[0])
  expect(after.hooks.PreToolUse[1]).toEqual({
    matcher: '^Bash$',
    hooks: [{ type: 'command', command: `node "${HOOK}"`, timeout: 30, statusMessage: 'triage-gate: judging the commit' }],
  })
})

test('install twice adds nothing the second time', () => {
  const path = file()
  installCodex(path, HOOK)
  const once = readFileSync(path, 'utf8')

  expect(installCodex(path, HOOK)).toBe('already there')
  expect(readFileSync(path, 'utf8')).toBe(once)
})

test('uninstall removes only ours', () => {
  const path = file()
  writeFileSync(path, JSON.stringify(OTHERS))
  installCodex(path, HOOK)

  expect(uninstallCodex(path, HOOK)).toBe('removed')
  expect(json(path)).toEqual(OTHERS)
  expect(uninstallCodex(path, HOOK)).toBe('not there')
})

test('a missing file is created', () => {
  const path = file()

  expect(installCodex(path, HOOK)).toBe('added')
  expect(json(path).hooks.PreToolUse).toHaveLength(1)
})

test('the hooks file follows CODEX_HOME, else the home folder', () => {
  expect(codexHooksFile({ CODEX_HOME: 'D:/codex' }, 'C:/Users/u')).toBe(join('D:/codex', 'hooks.json'))
  expect(codexHooksFile({}, 'C:/Users/u')).toBe(join('C:/Users/u', '.codex', 'hooks.json'))
})
