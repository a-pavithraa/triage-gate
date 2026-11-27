import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

export type Repo = {
  root: string
  write: (path: string, text: string) => void
  git: (...args: string[]) => string
  commit: (message: string) => void
}

/** `count` distinct lines, so each written file adds exactly that many to the diff. */
export const lines = (count: number, tag = 'line') =>
  Array.from({ length: count }, (_, at) => `// ${tag} ${at}`).join('\n') + '\n'

export function repo(): Repo {
  const root = mkdtempSync(join(tmpdir(), 'triage-hooks-')).replace(/\\/g, '/')
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...args], {
      cwd: root,
      encoding: 'utf8',
    })

  git('init', '-q')

  return {
    root,
    git,
    write(path, text) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    },
    commit(message) {
      git('add', '-A')
      git('commit', '-q', '-m', message)
    },
  }
}

/** A Java class `Money` in `base` that ten other classes name, so changing it reaches wide. */
export function widelyUsed(r: Repo, base = 'src') {
  r.write(`${base}/core/Money.java`, `class Money {\n${lines(5, 'money')}}\n`)

  for (let at = 0; at < 10; at++) {
    r.write(`${base}/use/User${at}.java`, `class User${at} { Money money; }\n`)
  }

  r.commit('start')
}

/** Eleven new 40-line files and a change to Money: about 450 lines in 12 files. */
export function wideChange(r: Repo, base = 'src') {
  r.write(`${base}/core/Money.java`, `class Money {\n${lines(10, 'changed')}}\n`)

  for (let at = 0; at < 11; at++) {
    r.write(`${base}/feature/F${at}.java`, lines(40, `f${at}`))
  }
}
