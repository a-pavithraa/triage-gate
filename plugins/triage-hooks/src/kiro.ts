import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const FILE = 'triage-gate.json'

export const kiroHooksDir = (home: string) => join(home, '.kiro', 'hooks')

/** Kiro's own hook file, so installing never edits another one; `shell` is the category every shell tool belongs to. */
const hookFile = (hookPath: string) => ({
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

export function installKiro(dir: string, hookPath: string): 'added' | 'already there' {
  const path = join(dir, FILE)
  const content = `${JSON.stringify(hookFile(hookPath), null, 2)}\n`

  if (existsSync(path) && readFileSync(path, 'utf8') === content) {
    return 'already there'
  }

  mkdirSync(dir, { recursive: true })
  writeFileSync(path, content)

  return 'added'
}

export function uninstallKiro(dir: string): 'removed' | 'not there' {
  const path = join(dir, FILE)

  if (!existsSync(path)) {
    return 'not there'
  }

  rmSync(path)

  return 'removed'
}
