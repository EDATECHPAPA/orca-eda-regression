import { assert, test } from 'orca/testing'
import { parseLog } from './parser'
import { readFileSync } from 'node:fs'

const fixture = (file: string) =>
  readFileSync(`tests/fixtures/${file.includes('.') ? file : `${file}.log`}`, 'utf8')

test('digital summary does not double count and finish alone is unknown', () => {
  const r = parseLog('vcs', fixture('vcs'), 'digital')
  assert.equal(r.status, 'fail')
  assert.equal(r.errors, 1)
  assert.equal(r.warnings, 1)
  assert.equal(r.finished, true)
  assert.equal(parseLog('incomplete', '$finish', 'digital').status, 'unknown')
  assert.equal(parseLog('pass', 'UVM_ERROR : 0\nTEST PASSED', 'digital').status, 'pass')
  assert.equal(parseLog('verilator', '%Fatal: failure', 'digital').fatals, 1)
})

test('VCS / UVM realistic pass and fail logs', () => {
  const pass = parseLog('vcs_uvm_pass', fixture('vcs_uvm_pass.log'), 'digital')
  assert.equal(pass.tool, 'vcs')
  assert.equal(pass.status, 'pass')
  assert.equal(pass.finished, true)
  assert.equal(pass.errors, 0)
  assert.equal(pass.fatals, 0)
  assert.equal(pass.warnings, 1)

  const fail = parseLog('vcs_uvm_fail', fixture('vcs_uvm_fail.log'), 'digital')
  assert.equal(fail.tool, 'vcs')
  assert.equal(fail.status, 'fail')
  assert.equal(fail.finished, true)
  assert.equal(fail.errors, 2)
  assert.equal(fail.fatals, 1)
  assert.equal(fail.warnings, 1)
  assert.ok(fail.failures.some(f => f.severity === 'fatal' && f.text.includes('WATCHDOG')))
})

test('Xcelium realistic pass and fail logs', () => {
  const pass = parseLog('xcelium_pass', fixture('xcelium_pass.log'), 'digital')
  assert.equal(pass.tool, 'xcelium')
  assert.equal(pass.status, 'pass')
  assert.equal(pass.finished, true)
  assert.equal(pass.errors, 0)
  assert.equal(pass.fatals, 0)
  assert.equal(pass.warnings, 1)

  const fail = parseLog('xcelium_fail', fixture('xcelium_fail.log'), 'digital')
  assert.equal(fail.tool, 'xcelium')
  assert.equal(fail.status, 'fail')
  assert.equal(fail.finished, true)
  assert.equal(fail.errors, 2)
  assert.equal(fail.fatals, 1)
  assert.equal(fail.warnings, 1)
})

test('Verilator realistic pass and fail logs', () => {
  const pass = parseLog('verilator_pass', fixture('verilator_pass.log'), 'digital')
  assert.equal(pass.tool, 'verilator')
  assert.equal(pass.status, 'pass')
  assert.equal(pass.finished, true)
  assert.equal(pass.errors, 0)
  assert.equal(pass.fatals, 0)
  assert.equal(pass.warnings, 1)

  const fail = parseLog('verilator_fail', fixture('verilator_fail.log'), 'digital')
  assert.equal(fail.tool, 'verilator')
  assert.equal(fail.status, 'fail')
  assert.equal(fail.warnings, 1)
  assert.equal(fail.errors, 2)
})

test('Spectre realistic pass, fail, and incomplete logs', () => {
  const legacy = parseLog('spectre', fixture('spectre'), 'spectre')
  assert.equal(legacy.status, 'fail')
  assert.equal(legacy.warnings, 2)

  const pass = parseLog('spectre_pass', fixture('spectre_pass.log'), 'spectre')
  assert.equal(pass.tool, 'spectre')
  assert.equal(pass.status, 'pass')
  assert.equal(pass.finished, true)
  assert.equal(pass.errors, 0)
  assert.equal(pass.fatals, 0)
  assert.equal(pass.warnings, 2)

  const fail = parseLog('spectre_fail', fixture('spectre_fail.log'), 'spectre')
  assert.equal(fail.tool, 'spectre')
  assert.equal(fail.status, 'fail')
  assert.ok(fail.errors >= 1)
  assert.ok(fail.fatals >= 1)
  assert.equal(fail.warnings, 1)

  const incomplete = parseLog('spectre_incomplete', 'Cadence Spectre\ntran: time = 10 ns (10 %)', 'spectre')
  assert.equal(incomplete.status, 'unknown')
})

test('PrimeTime single-scenario, report_timing, and setup+hold non-overwrite', () => {
  const t = parseLog('sta', fixture('timing'), 'timing')
  assert.equal(t.wns, -0.12)
  assert.equal(t.tns, -1.25)
  assert.equal(t.endpoints, 4)
  assert.equal(t.path, 'u_a/Q → u_b/D')
  assert.equal(t.status, 'fail')

  assert.equal(parseLog('clean', 'WNS 0.1\nTNS 0', 'timing').status, 'pass')

  const rtPass = parseLog('rt_pass', fixture('primetime_report_timing_pass.rpt'), 'timing')
  assert.equal(rtPass.tool, 'primetime')
  assert.equal(rtPass.status, 'pass')
  assert.equal(rtPass.wns, 0.085)
  assert.equal(rtPass.path, 'u_ctrl/state_reg[2] → u_fifo/wr_ptr_reg[5]')

  // Hold clean report after failing setup report must NOT overwrite setup failure
  const setupFailHoldPass = parseLog(
    'qor',
    [
      'Design  WNS: -0.145  TNS: -3.420  Number of Violating Paths: 27',
      'Design (Hold)  WNS: 0.012  TNS: 0.000  Number of Violating Paths: 0'
    ].join('\n'),
    'timing'
  )
  assert.equal(setupFailHoldPass.status, 'fail')
  assert.equal(setupFailHoldPass.wns, -0.145)
  assert.equal(setupFailHoldPass.tns, -3.42)
  assert.equal(setupFailHoldPass.endpoints, 27)

  assert.equal(parseLog('timing_incomplete', 'Loading design soc_top...', 'timing').status, 'unknown')
})

test('PrimeTime MCMM multi-corner/multi-mode fail and pass reports', () => {
  const mcmmFail = parseLog('mcmm_fail', fixture('primetime_mcmm_fail.rpt'), 'timing')
  assert.equal(mcmmFail.tool, 'primetime')
  assert.equal(mcmmFail.status, 'fail')
  assert.equal(mcmmFail.errors, 0)
  assert.equal(mcmmFail.warnings, 1)
  assert.equal(mcmmFail.wns, -0.145)
  assert.equal(mcmmFail.tns, -3.515)
  assert.equal(mcmmFail.endpoints, 32)
  assert.equal(mcmmFail.path, 'u_core/u_alu/op_a_reg[15] → u_core/u_alu/res_reg[31]')
  assert.equal(mcmmFail.scenarios?.length, 3)

  const [s0, s1, s2] = mcmmFail.scenarios!
  assert.equal(s0.scenario, 'func_ssg_0p72v_125c_cworst')
  assert.equal(s0.mode, 'func')
  assert.equal(s0.corner, 'ssg_0p72v_125c')
  assert.equal(s0.checkType, 'setup')
  assert.equal(s0.wns, -0.145)
  assert.equal(s0.tns, -3.42)
  assert.equal(s0.endpoints, 27)
  assert.equal(s0.status, 'fail')

  assert.equal(s1.scenario, 'func_ffg_0p88v_m40c_cbest')
  assert.equal(s1.checkType, 'hold')
  assert.equal(s1.wns, -0.018)
  assert.equal(s1.tns, -0.095)
  assert.equal(s1.endpoints, 5)
  assert.equal(s1.status, 'fail')

  assert.equal(s2.scenario, 'scan_ssg_0p72v_125c_cworst')
  assert.equal(s2.wns, 0.042)
  assert.equal(s2.tns, 0)
  assert.equal(s2.endpoints, 0)
  assert.equal(s2.status, 'pass')

  const mcmmPass = parseLog('mcmm_pass', fixture('primetime_mcmm_pass.rpt'), 'timing')
  assert.equal(mcmmPass.tool, 'primetime')
  assert.equal(mcmmPass.status, 'pass')
  assert.equal(mcmmPass.wns, 0)
  assert.equal(mcmmPass.tns, 0)
  assert.equal(mcmmPass.endpoints, 0)
  assert.equal(mcmmPass.scenarios?.length, 4)
  assert.ok(mcmmPass.scenarios!.every(s => s.status === 'pass'))
})

test('pytest regression summary and failure details', () => {
  const r = parseLog(
    'pytest',
    '================ FAILURES ================\n________ TestRouting::test_connect ________\nE   AssertionError: disconnected\n================ short test summary info ================\nFAILED tests/test_route.py::TestRouting::test_connect - AssertionError: disconnected\n============= 3 failed, 743 passed, 2 skipped, 1 warning in 51.23s =============',
    'pytest'
  )
  assert.equal(r.status, 'fail')
  assert.equal(r.tool, 'pytest')
  assert.equal(r.passed, 743)
  assert.equal(r.failed, 3)
  assert.equal(r.skipped, 2)
  assert.equal(r.warnings, 1)
  assert.equal(r.duration, 51.23)
  assert.equal(r.failures.length, 3)
  assert.equal(parseLog('incomplete', 'collecting...', 'pytest').status, 'unknown')
})

test('path estimates deduplicate endpoints and yield to timing summaries', () => {
  const paths = 'Startpoint: a\nEndpoint: b (pin)\nslack (VIOLATED) -0.2\nStartpoint: c\nEndpoint: b (pin)\nslack (VIOLATED) -0.1\n'
  const estimated = parseLog('paths', paths, 'timing')
  assert.equal(estimated.endpoints, 1)
  assert.equal(estimated.endpointsEstimated, true)
  assert.equal(estimated.tns, null)
  const summary = parseLog('summary', paths + 'WNS: -0.05\nTNS: -9\nNVP: 12\n', 'timing')
  assert.equal(summary.wns, -0.05)
  assert.equal(summary.tns, -9)
  assert.equal(summary.endpoints, 12)
})

test('detects and parses Questa diagnostics', () => {
  const result = parseLog('questa', 'QuestaSim vsim\n# ** Warning: caution\n# ** Error: broken\nTEST PASSED\n', 'digital')
  assert.equal(result.tool, 'questa')
  assert.equal(result.errors, 1)
  assert.equal(result.warnings, 1)
  assert.equal(result.status, 'fail')
})
