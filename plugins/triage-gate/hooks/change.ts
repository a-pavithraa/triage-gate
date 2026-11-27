import type { ChangedFile, Scope } from '../types'
import { countUsers, lineCount, parseNumstat, parseRaw, usersQuery } from './blast'

/** Runs git and returns its stdout, or `undefined` when it failed. The mod passes one built on `$`, a hook one on Node. */
export type Git = (args: string[], where?: { cwd?: string; stdin?: string }) => Promise<string | undefined>
export type ReadText = (path: string) => Promise<string>
export type Untracked = { file: ChangedFile; text: string }[]
export type Change = { range: string; limit: string[]; paths?: string[]; tracked: ChangedFile[]; untracked: Untracked }

const UNTRACKED_READ = 30
const FAN_IN_FILES = 15
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'

export const inside = (cwd: string | undefined) => (cwd === undefined ? {} : { cwd })

const pathspec = (paths: string[] | undefined) => (paths === undefined ? [] : ['--', ...paths])

export async function hexOf(text: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))

  return [...new Uint8Array(digest)]
    .slice(0, 8)
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('')
}

async function untrackedFiles(git: Git, read: ReadText, cwd?: string, within?: string[]): Promise<Untracked> {
  const listed = (await git(['ls-files', '--others', '--exclude-standard', ...pathspec(within)], inside(cwd))) ?? ''
  const paths = listed.split(/\r?\n/).filter(Boolean)

  return Promise.all(
    paths.map(async (path, at) => {
      const from = cwd === undefined ? path : `${cwd}/${path}`
      const text = at < UNTRACKED_READ ? await read(from).catch(() => '') : ''
      const file: ChangedFile = { path, added: lineCount(text), removed: 0, isNew: true }

      return { file, text }
    }),
  )
}

/** Already staged files, from the top of the repo (`:/`) since `cwd` may be a subfolder; `undefined` when git failed. */
async function stagedPaths(git: Git, cwd?: string) {
  const listed = await git(['diff', '--cached', '--name-only', '-z'], inside(cwd))

  return listed
    ?.split('\0')
    .filter(Boolean)
    .map(path => `:/${path}`)
}

/**
 * What a commit of `scope` would take; `undefined` when git failed. With `added` paths, the change is what was staged
 * plus those paths against HEAD. A staged file's unstaged edits are counted too, which errs towards judging more.
 */
export async function changeOf(git: Git, read: ReadText, scope: Scope, cwd?: string, added?: string[]): Promise<Change | undefined> {
  const first = scope === 'staged' ? '--cached' : 'HEAD'
  const staged = added === undefined ? undefined : await stagedPaths(git, cwd)
  const limit = added === undefined || staged === undefined ? [] : pathspec([...staged, ...added])
  const paths = limit.length === 0 ? undefined : added
  const againstHead = await git(['diff', first, '--numstat', ...limit], inside(cwd))
  const hasHead = againstHead !== undefined || scope === 'staged'
  const range = hasHead ? first : EMPTY_TREE
  const numstat = hasHead ? againstHead : await git(['diff', EMPTY_TREE, '--numstat', ...limit], inside(cwd))

  if (numstat === undefined) {
    return undefined
  }

  const untracked = scope === 'tree' ? await untrackedFiles(git, read, cwd, paths) : []

  return { range, limit, ...(paths === undefined ? {} : { paths }), tracked: parseNumstat(numstat), untracked }
}

/**
 * The paths and blobs the commit would take, so a change gets one fingerprint however it was judged: as a working
 * tree with new files, or after they were staged. Falls back to the diff text when git cannot hash the files.
 */
export async function fingerprintOf(git: Git, { range, limit, untracked }: Change, cwd?: string) {
  const raw = await git(['diff', range, '--raw', '-z', '--no-abbrev', '--no-renames', ...limit], inside(cwd))
  const [prefix = '', up = ''] = ((await git(['rev-parse', '--show-prefix', '--show-cdup'], inside(cwd))) ?? '').split(/\r?\n/)
  const changed = [
    ...parseRaw(raw ?? '').map(({ path, blob }) => ({ path, from: `${up}${path}`, blob })),
    ...untracked.map(({ file }) => ({ path: `${prefix}${file.path}`, from: file.path, blob: undefined })),
  ]
  const unhashed = changed.filter(({ blob }) => blob === undefined).map(({ from }) => from)
  const hashed =
    unhashed.length === 0 ? '' : await git(['hash-object', '--stdin-paths'], { ...inside(cwd), stdin: unhashed.join('\n') })

  if (raw === undefined || hashed === undefined) {
    const diff = (await git(['diff', range, ...limit], inside(cwd))) ?? ''

    return hexOf([diff, ...untracked.map(({ file, text }) => `${file.path}\n${text}`)].join('\n'))
  }

  const blobs = hashed.split(/\r?\n/)
  let next = 0
  const lines = changed.map(({ path, blob }) => `${path}\t${blob === undefined ? blobs[next++] : (blob ?? '-')}`)

  return hexOf(lines.sort().join('\n'))
}

async function usersOf(git: Git, file: ChangedFile, cwd?: string): Promise<ChangedFile> {
  const query = usersQuery(file.path)

  if (query === undefined || file.isNew) {
    return file
  }

  const found = (await git(['grep', '--full-name', ...query], inside(cwd))) ?? ''

  return { ...file, usedBy: countUsers(found, file.path) }
}

/** The files with how many code files use each, counted for the first few only: a grep per file is slow. */
export function withUsers(git: Git, files: ChangedFile[], cwd?: string): Promise<ChangedFile[]> {
  return Promise.all(files.map((file, at) => (at < FAN_IN_FILES ? usersOf(git, file, cwd) : file)))
}
