import { defineCheck } from 'orca/testing'

export default defineCheck({
  fresh: {},
  populated: {
    storage: {
      runs: [
        {
          name: 'timing',
          kind: 'timing',
          tool: 'primetime',
          status: 'fail',
          finished: true,
          errors: 0,
          fatals: 0,
          warnings: 1,
          failures: [],
          wns: -0.2,
          tns: -1,
          endpoints: 2,
          path: 'A → B',
          scenarios: [
            { scenario: 'func_ssg_0p72v_125c', checkType: 'setup', wns: -0.2, tns: -1, endpoints: 2, status: 'fail' },
            { scenario: 'scan_ffg_0p88v_m40c', checkType: 'hold', wns: 0.05, tns: 0, endpoints: 0, status: 'pass' }
          ]
        }
      ]
    }
  }
})
