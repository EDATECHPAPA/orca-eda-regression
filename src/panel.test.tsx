import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'

test('accepts a log and filters messages', async () => {
  const host = mockHost({
    requests: {
      'runs.list': () => ({ runs: [] }),
      'runs.add': ({ name, kind }) => ({
        runs: [
          {
            name,
            kind,
            status: 'fail',
            finished: false,
            errors: 1,
            fatals: 0,
            warnings: 0,
            failures: [{ severity: 'error', line: 1, text: 'broken' }],
            wns: null,
            tns: null,
            endpoints: null,
            path: null
          }
        ]
      }),
      'runs.clear': () => ({ runs: [] })
    }
  })
  const view = await mount(panel, { host })
  await view.type({ label: 'Run name' }, 'smoke')
  await view.type({ label: 'Log text' }, 'error')
  await view.press({ text: 'Analyze log' })
  assert.ok(view.find({ text: 'FAIL' }))
  await view.type({ label: 'Filter failures' }, 'absent')
  assert.ok(view.find({ text: 'No matching messages.' }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('scans workspace and loads a selected file with MCMM scenarios', async () => {
  const host = mockHost({
    requests: {
      'runs.list': () => ({ runs: [] }),
      'workspace.scan': () => ({ files: ['tests/mcmm.rpt'], truncated: false }),
      'workspace.load': ({ path, kind }) => ({
        runs: [
          {
            name: path,
            kind,
            tool: 'primetime',
            status: 'fail',
            finished: true,
            errors: 0,
            fatals: 0,
            warnings: 0,
            failures: [],
            wns: -0.145,
            tns: -3.42,
            endpoints: 27,
            path: 'u_a/Q → u_b/D',
            scenarios: [
              { scenario: 'func_ssg_0p72v_125c', checkType: 'setup', wns: -0.145, tns: -3.42, endpoints: 27, status: 'fail' }
            ]
          }
        ]
      })
    }
  })
  const view = await mount(panel, { host })
  await view.press({ text: 'Scan workspace' })
  await view.press({ text: 'Load tests/mcmm.rpt' })
  assert.ok(view.find({ text: 'FAIL' }))
  assert.ok(view.find({ text: /func_ssg_0p72v_125c/ }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})
