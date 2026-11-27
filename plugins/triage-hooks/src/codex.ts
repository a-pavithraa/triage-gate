import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

type Command = { type: string; command: string; [key: string]: unknown }
type Group = { matcher?: string; hooks: Command[] }
type HooksFile = { hooks?: Record<string, Group[]>; [key: string]: unknown }

export const codexHooksFile = (env: Record<string, string | undefined>, home: string) =>
  join(env.CODEX_HOME ?? join(home, '.codex'), 'hooks.json')

const commandOf = (hookPath: string) => `node "${hookPath}"`

const ours = (hookPath: string) => ({
  matcher: '^Bash$',
  hooks: [{ type: 'command', command: commandOf(hookPath), timeout: 30, statusMessage: 'triage-gate: judging the commit' }],
})

const isOurs = (group: Group, hookPath: string) => group.hooks.some(hook => hook.command === commandOf(hookPath))

const readHooks = (file: string): HooksFile => (existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as HooksFile) : {})

function writeHooks(file: string, content: HooksFile) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(content, null, 2)}\n`)
}

/** Adds the hook under PreToolUse and leaves every other entry and key of the user's file as it was. */
export function installCodex(file: string, hookPath: string): 'added' | 'already there' {
  const content = readHooks(file)
  const groups = content.hooks?.PreToolUse ?? []

  if (groups.some(group => isOurs(group, hookPath))) {
    return 'already there'
  }

  writeHooks(file, { ...content, hooks: { ...content.hooks, PreToolUse: [...groups, ours(hookPath)] } })

  return 'added'
}

export function uninstallCodex(file: string, hookPath: string): 'removed' | 'not there' {
  const content = readHooks(file)
  const groups = content.hooks?.PreToolUse ?? []
  const kept = groups.filter(group => !isOurs(group, hookPath))

  if (kept.length === groups.length) {
    return 'not there'
  }

  const { PreToolUse: _dropped, ...otherEvents } = content.hooks ?? {}
  writeHooks(file, { ...content, hooks: kept.length === 0 ? otherEvents : { ...otherEvents, PreToolUse: kept } })

  return 'removed'
}
