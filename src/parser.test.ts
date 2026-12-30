import { assert, test } from 'orca/testing'
import { parseLog } from './parser'
import { readFileSync } from 'node:fs'
const fixture = (name: string) => readFileSync(`tests/fixtures/${name}.log`, 'utf8')
test('digital summary does not double count and finish alone is unknown', () => {
 const r = parseLog('vcs', fixture('vcs'), 'digital'); assert.equal(r.status, 'fail'); assert.equal(r.errors, 1); assert.equal(r.warnings, 1); assert.equal(r.finished, true)
 assert.equal(parseLog('incomplete', '$finish', 'digital').status, 'unknown')
 assert.equal(parseLog('pass', 'UVM_ERROR : 0\nTEST PASSED', 'digital').status, 'pass')
 assert.equal(parseLog('verilator', '%Fatal: failure', 'digital').fatals, 1)
})
test('spectre and timing', () => {
 const s = parseLog('spectre', fixture('spectre'), 'spectre'); assert.equal(s.status, 'fail'); assert.equal(s.warnings, 2)
 const t = parseLog('sta', fixture('timing'), 'timing'); assert.equal(t.wns, -0.12); assert.equal(t.tns, -1.25); assert.equal(t.endpoints, 4); assert.equal(t.path, 'u_a/Q → u_b/D'); assert.equal(t.status, 'fail')
 assert.equal(parseLog('clean', 'WNS 0.1\nTNS 0', 'timing').status, 'pass')
})
test('pytest regression summary and failure details', () => {
 const r = parseLog('pytest', '================ FAILURES ================\n________ TestRouting::test_connect ________\nE   AssertionError: disconnected\n================ short test summary info ================\nFAILED tests/test_route.py::TestRouting::test_connect - AssertionError: disconnected\n============= 3 failed, 743 passed, 2 skipped, 1 warning in 51.23s =============', 'pytest')
 assert.equal(r.status, 'fail'); assert.equal(r.passed, 743); assert.equal(r.failed, 3); assert.equal(r.skipped, 2); assert.equal(r.warnings, 1); assert.equal(r.duration, 51.23); assert.equal(r.failures.length, 3)
 assert.equal(parseLog('incomplete', 'collecting...', 'pytest').status, 'unknown')
})
