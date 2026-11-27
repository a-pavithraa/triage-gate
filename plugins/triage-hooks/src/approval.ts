import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'

import { changeOf, fingerprintOf } from '../../triage-gate/hooks/change'
import type { Blast, Subject } from '../../triage-gate/types'
import { nodeGit, readText } from './git'

export type Held = { fingerprint: string; subject: Subject; reasons: string[]; blast: Blast }

export const SELF_APPROVAL = /triage-hook\.mjs["']?\s+approve\b|triage-gate[\\/]+approved\b/

const MOVED_ON = 'The change has been edited since it was held. Ask the agent to commit again so it is judged again.'

/** Where this repository's holds and approvals live: inside its git dir, so worktrees get their own and the tree stays clean. */
export async function stateDir(cwd: string) {
  const path = (await nodeGit()(['rev-parse', '--git-path', 'triage-gate'], { cwd }))?.trim()

  if (path === undefined || path === '') {
    throw new Error(`${cwd} is not inside a git repository`)
  }

  const dir = isAbsolute(path) ? path : join(cwd, path)
  await mkdir(dir, { recursive: true })

  return dir
}

export async function recordHold(cwd: string, held: Held) {
  await writeFile(join(await stateDir(cwd), 'held.json'), JSON.stringify(held, null, 2))
}

export async function approvedIn(cwd: string) {
  const listed = await readFile(join(await stateDir(cwd), 'approved'), 'utf8').catch(() => '')

  return listed.split(/\r?\n/).filter(Boolean)
}

export async function lastHold(cwd: string): Promise<Held | undefined> {
  const text = await readFile(join(await stateDir(cwd), 'held.json'), 'utf8').catch(() => undefined)

  return text === undefined ? undefined : (JSON.parse(text) as Held)
}

/** Approves the last hold only while the change still matches it, the way the mod's `/gate approve` does. */
export async function approve(cwd: string): Promise<{ ok: true; reasons: string[] } | { ok: false; why: string }> {
  const held = await lastHold(cwd)

  if (held === undefined) {
    return { ok: false, why: 'Nothing is held in this repository.' }
  }

  const git = nodeGit()
  const { scope, cwd: at, paths } = held.subject
  const change = await changeOf(git, readText, scope, at, paths)
  const now = change === undefined ? undefined : await fingerprintOf(git, change, at)

  if (now !== held.fingerprint) {
    return { ok: false, why: MOVED_ON }
  }

  await appendFile(join(await stateDir(cwd), 'approved'), `${held.fingerprint}\n`)

  return { ok: true, reasons: held.reasons }
}
