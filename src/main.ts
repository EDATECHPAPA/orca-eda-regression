import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { resolve, relative, join, isAbsolute, sep } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { parseLog, type Result } from './parser'
import './protocol'
export default function activate(orca: OrcaWorkerApi): void {
  const list = async (): Promise<Result[]> => { const value = await orca.storage.get('runs'); return Array.isArray(value) ? value as Result[] : [] }
  const root = async (): Promise<string> => {
    const context = await orca.host.call('workspace.readContext')
    const list = await orca.host.call('workspace.list')
    const ws = list.workspaces.find(w => w.id === context?.workspaceId)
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
  const add = async (name: string, text: string, kind: import('./parser').Kind): Promise<Result[]> => {
    if (!name.trim() || !text.trim() || !['digital', 'spectre', 'timing', 'pytest'].includes(kind) || text.length > 500000) throw new Error('Provide a name and log (up to 500,000 characters) and a valid log type.')
    const runs = [...await list(), parseLog(name.trim().slice(0, 100), text, kind)].slice(-50)
    await orca.storage.set('runs', runs); orca.panels.post('runs.changed', { runs }); return runs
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
      } else if (info.isFile() && /\.(?:log|rpt)$/i.test(file)) files.push(relative(base, file))
    }
    await walk(target, 0); return { files, truncated }
  })
  orca.panels.handle('workspace.load', async ({ path, kind }) => {
    const base = await root(), target = await safePath(base, path)
    if (!/\.(?:log|rpt)$/i.test(target) || !(await stat(target)).isFile()) throw new Error('Choose a .log or .rpt file.')
    if ((await stat(target)).size > 500000) throw new Error('Log exceeds 500,000 bytes.')
    return { runs: await add(relative(base, target), await readFile(target, 'utf8'), kind) }
  })
  orca.panels.handle('runs.list', async () => ({ runs: await list() }))
  orca.panels.handle('runs.add', async ({ name, text, kind }) => {
    return { runs: await add(name, text, kind) }
  })
  orca.panels.handle('runs.clear', async () => { const runs: Result[] = []; await orca.storage.set('runs', runs); orca.panels.post('runs.changed', { runs }); return { runs } })
}
