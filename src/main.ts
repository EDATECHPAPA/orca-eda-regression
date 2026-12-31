import { readdir, realpath, stat } from 'node:fs/promises'
import { resolve, relative, join, isAbsolute, sep } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { readBoundedLogFile, SUPPORTED_LOG_EXT, truncateLogText } from './log-reader'
import { parseLog, type Kind, type Result } from './parser'
import './protocol'

export default function activate(orca: OrcaWorkerApi): void {
  const list = async (): Promise<Result[]> => {
    const value = await orca.storage.get('runs')
    return Array.isArray(value) ? value as Result[] : []
  }

  const root = async (): Promise<string> => {
    const context = await orca.host.call('workspace.readContext')
    const workspaces = await orca.host.call('workspace.list')
    const ws = workspaces.workspaces.find(w => w.id === context?.workspaceId)
    if (!ws) throw new Error('No focused workspace found.')
    if (ws.hostId && ws.hostId !== 'local') throw new Error('Remote workspaces are not supported.')
    return realpath(ws.path)
  }

  const safePath = async (base: string, path: string): Promise<string> => {
    if (isAbsolute(path) || path.split(/[\\/]/).includes('..')) throw new Error('Choose a relative path inside the workspace.')
    const target = await realpath(resolve(base, path || '.'))
    const rel = relative(base, target)
    if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) throw new Error('Choose a path inside the workspace.')
    return target
  }

  const add = async (
    name: string,
    text: string,
    kind: Kind,
    meta?: { truncated?: boolean; totalBytes?: number }
  ): Promise<Result[]> => {
    if (!name.trim() || !text.trim() || !['digital', 'spectre', 'timing', 'pytest'].includes(kind)) {
      throw new Error('Provide a name, non-empty log, and valid log type.')
    }
    const bounded = meta?.truncated ? { text, truncated: false } : truncateLogText(text)
    const parsed = parseLog(name.trim().slice(0, 100), bounded.text, kind)
    if (meta?.truncated || bounded.truncated) {
      parsed.truncated = true
      if (parsed.status === 'pass') parsed.status = 'unknown'
    }
    if (meta?.totalBytes !== undefined) {
      parsed.totalBytes = meta.totalBytes
    }
    const runs = [...await list(), parsed].slice(-50)
    await orca.storage.set('runs', runs)
    orca.panels.post('runs.changed', { runs })
    return runs
  }

  orca.panels.handle('workspace.scan', async ({ path }) => {
    const base = await root(), target = await safePath(base, path), files: string[] = []
    let visited = 0, truncated = false
    const walk = async (file: string, depth: number): Promise<void> => {
      if (++visited > 2000 || files.length >= 100 || depth > 8) { truncated = true; return }
      const info = await stat(file)
      if (info.isDirectory()) {
        for (const entry of await readdir(file, { withFileTypes: true })) {
          if (entry.isSymbolicLink() || (entry.isDirectory() && /^(?:\.git|node_modules|\.orca)$/.test(entry.name))) continue
          await walk(join(file, entry.name), depth + 1)
          if (truncated) break
        }
      } else if (info.isFile() && SUPPORTED_LOG_EXT.test(file)) {
        files.push(relative(base, file))
      }
    }
    await walk(target, 0)
    return { files, truncated }
  })

  orca.panels.handle('workspace.load', async ({ path, kind }) => {
    const base = await root(), target = await safePath(base, path)
    if (!SUPPORTED_LOG_EXT.test(target) || !(await stat(target)).isFile()) {
      throw new Error('Choose a .log, .rpt, .qor, .sta, or .timing file.')
    }
    const read = await readBoundedLogFile(target)
    if (!read.text.trim()) throw new Error('Log file is empty.')
    return {
      runs: await add(relative(base, target), read.text, kind, {
        truncated: read.truncated,
        totalBytes: read.totalBytes
      })
    }
  })

  orca.panels.handle('runs.list', async () => ({ runs: await list() }))
  orca.panels.handle('runs.add', async ({ name, text, kind }) => ({ runs: await add(name, text, kind) }))
  orca.panels.handle('runs.clear', async () => {
    const runs: Result[] = []
    await orca.storage.set('runs', runs)
    orca.panels.post('runs.changed', { runs })
    return { runs }
  })
}
