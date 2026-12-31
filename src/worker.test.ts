import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './main'

test('stores parsed runs and clears them', async () => {
  const worker = await mountWorker(main)
  const result = await worker.request('runs.add', {
    name: 'smoke',
    kind: 'digital',
    text: 'UVM_ERROR @ 4: broken\nTEST FAILED'
  })
  assert.equal(result.runs[0].status, 'fail')
  assert.equal((await worker.request('runs.list')).runs.length, 1)
  assert.equal(worker.posts[0].event, 'runs.changed')
  assert.equal((await worker.request('runs.clear')).runs.length, 0)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('scans and loads workspace logs, MCMM reports, and rejects traversal', async () => {
  const host = mockHost({
    capabilities: ['workspace:read', 'storage:own'],
    results: {
      'workspace.readContext': { workspaceId: 'w', branch: 'main', displayName: 'test', terminals: [] },
      'workspace.list': {
        workspaces: [{ id: 'w', kind: 'folder', name: 'test', path: process.cwd(), branch: null, hostId: 'local' }],
        truncated: false
      }
    }
  })
  const worker = await mountWorker(main, { host })
  const scan = await worker.request('workspace.scan', { path: 'tests/fixtures' })
  assert.ok(scan.files.includes('tests/fixtures/vcs.log'))
  assert.ok(scan.files.includes('tests/fixtures/primetime_mcmm_fail.rpt'))

  const loaded = await worker.request('workspace.load', { path: 'tests/fixtures/vcs.log', kind: 'digital' })
  assert.equal(loaded.runs[0].status, 'fail')

  const mcmm = await worker.request('workspace.load', { path: 'tests/fixtures/primetime_mcmm_fail.rpt', kind: 'timing' })
  const latest = mcmm.runs[mcmm.runs.length - 1]
  assert.equal(latest.status, 'fail')
  assert.equal(latest.scenarios?.length, 3)

  await assert.rejects(() => worker.request('workspace.scan', { path: '../' }))
  await assert.rejects(() => worker.request('workspace.load', { path: '/tmp/out.log', kind: 'digital' }))
  await worker.deactivate()
})

test('loads large >500KB simulation logs via bounded head+tail reading', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'orca-eda-worker-large-'))
  try {
    const logPath = join(dir, 'large_vcs.log')
    const head = 'Chronologic VCS simulator copyright 1991-2025\nWarning-[TMPO] missing timescale\n'
    const middle = 'UVM_INFO @ 100: heartbeat transfer ok\n'.repeat(20_000)
    const tail = 'UVM_ERROR : 0\nUVM_FATAL : 0\n$finish\nV C S   S i m u l a t i o n   R e p o r t\n'
    await writeFile(logPath, head + middle + tail, 'utf8')

    const host = mockHost({
      capabilities: ['workspace:read', 'storage:own'],
      results: {
        'workspace.readContext': { workspaceId: 'w', branch: 'main', displayName: 'large', terminals: [] },
        'workspace.list': {
          workspaces: [{ id: 'w', kind: 'folder', name: 'large', path: dir, branch: null, hostId: 'local' }],
          truncated: false
        }
      }
    })
    const worker = await mountWorker(main, { host })
    const loaded = await worker.request('workspace.load', { path: 'large_vcs.log', kind: 'digital' })
    const run = loaded.runs[0]
    assert.equal(run.status, 'unknown')
    assert.equal(run.tool, 'vcs')
    assert.equal(run.truncated, true)
    assert.ok((run.totalBytes ?? 0) > 500_000)
    await worker.deactivate()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
