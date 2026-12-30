import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './main'
test('stores parsed runs and clears them', async () => {
 const worker = await mountWorker(main)
 const result = await worker.request('runs.add', {name:'smoke',kind:'digital',text:'UVM_ERROR @ 4: broken\nTEST FAILED'})
 assert.equal(result.runs[0].status, 'fail')
 assert.equal((await worker.request('runs.list')).runs.length, 1)
 assert.equal(worker.posts[0].event, 'runs.changed')
 assert.equal((await worker.request('runs.clear')).runs.length, 0)
 assert.deepEqual(worker.refusals, [])
 await worker.deactivate()
})

test('scans and loads workspace logs and rejects traversal', async () => {
 const host = mockHost({ capabilities: ['workspace:read', 'storage:own'], results: {
  'workspace.readContext': { workspaceId: 'w', branch: 'main', displayName: 'test', terminals: [] },
  'workspace.list': { workspaces: [{ id: 'w', kind: 'folder', name: 'test', path: process.cwd(), branch: null, hostId: 'local' }], truncated: false }
 } })
 const worker = await mountWorker(main, { host })
 const scan = await worker.request('workspace.scan', { path: 'tests/fixtures' })
 assert.ok(scan.files.includes('tests/fixtures/vcs.log'))
 const loaded = await worker.request('workspace.load', { path: 'tests/fixtures/vcs.log', kind: 'digital' })
 assert.equal(loaded.runs[0].status, 'fail')
 await assert.rejects(() => worker.request('workspace.scan', { path: '../' }))
 await assert.rejects(() => worker.request('workspace.load', { path: '/tmp/out.log', kind: 'digital' }))
 await worker.deactivate()
})
