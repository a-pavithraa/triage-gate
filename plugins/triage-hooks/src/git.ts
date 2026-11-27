import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'

import type { Git, ReadText } from '../../triage-gate/hooks/change'

const MAX_OUTPUT = 64 * 1024 * 1024

export const nodeGit = (): Git => (args, where = {}) =>
  new Promise(resolve => {
    const child = execFile('git', args, { cwd: where.cwd, encoding: 'utf8', maxBuffer: MAX_OUTPUT }, (error, stdout) =>
      resolve(error === null ? stdout : undefined),
    )

    child.stdin?.end(where.stdin ?? '')
  })

export const readText: ReadText = path => readFile(path, 'utf8')
