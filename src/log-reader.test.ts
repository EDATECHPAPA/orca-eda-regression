import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { readBoundedLogFile, truncateLogText } from './log-reader'
import { parseLog } from './parser'

test('truncateLogText keeps small logs untouched and head+tail samples large logs', () => {
  const small = 'UVM_INFO @ 0: start\nTEST PASSED\n'
  const rSmall = truncateLogText(small, { maxChars: 1024, headChars: 256 })
  assert.equal(rSmall.truncated, false)
  assert.equal(rSmall.text, small)
  assert.equal(rSmall.omittedChars, 0)

  const header = 'Chronologic VCS simulator copyright 1991-2025\nWarning-[TMPO] missing timescale\n'
  const middle = 'UVM_INFO @ 100: heartbeat tick data payload\n'.repeat(500)
  const tail = 'UVM_ERROR : 0\nUVM_FATAL : 0\n$finish\nV C S   S i m u l a t i o n   R e p o r t\n'
  const big = header + middle + tail

  const rBig = truncateLogText(big, { maxChars: 1024, headChars: 256 })
  assert.equal(rBig.truncated, true)
  assert.ok(rBig.omittedChars > 0)
  assert.ok(rBig.text.includes('Chronologic VCS simulator'))
  assert.ok(rBig.text.includes('UVM_ERROR : 0'))
  assert.ok(rBig.text.includes('[orca-eda-regression: truncated'))

  const parsed = parseLog('large_pasted', rBig.text, 'digital')
  assert.equal(parsed.tool, 'vcs')
  assert.equal(parsed.status, 'unknown')
  assert.equal(parsed.warnings, 1)
  assert.equal(parsed.errors, 0)
})

test('readBoundedLogFile reads large log files with head+tail without loading full file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'orca-eda-log-reader-'))
  try {
    const smallPath = join(dir, 'small.log')
    await writeFile(smallPath, 'WNS: 0.12\nTNS: 0.0\n', 'utf8')
    const smallRes = await readBoundedLogFile(smallPath, { maxBytes: 4096, headBytes: 1024 })
    assert.equal(smallRes.truncated, false)
    assert.equal(smallRes.omittedBytes, 0)
    assert.equal(smallRes.text, 'WNS: 0.12\nTNS: 0.0\n')

    // Build a >1.2 MB log with multi-byte UTF-8 characters in the middle
    const largePath = join(dir, 'huge_sim.log')
    const head = 'TOOL:\txrun(64)\t24.03-s002: Started\nxmelab: *W,CUVWSI unconnected port\n'
    const fillerLine = 'UVM_INFO @ 500: streaming packet payload — 波形数据 — 0123456789abcdef\n'
    const filler = fillerLine.repeat(18_000)
    const tail = [
      '--- UVM Report Summary ---',
      'UVM_WARNING : 1',
      'UVM_ERROR : 0',
      'UVM_FATAL : 0',
      'xmsim: *N,RNQUIE: Simulation is complete.',
      'TOOL:\txrun(64)\t24.03-s002: Exiting on Dec 30, 2026'
    ].join('\n') + '\n'
    await writeFile(largePath, head + filler + tail, 'utf8')

    const largeRes = await readBoundedLogFile(largePath, { maxBytes: 8192, headBytes: 1024 })
    assert.equal(largeRes.truncated, true)
    assert.ok(largeRes.totalBytes > 1_000_000)
    assert.equal(largeRes.readBytes, 8192)
    assert.ok(largeRes.omittedBytes > 1_000_000)
    assert.ok(!largeRes.text.includes('\uFFFD'))
    assert.ok(largeRes.text.includes('TOOL:\txrun(64)'))
    assert.ok(largeRes.text.includes('xmsim: *N,RNQUIE: Simulation is complete.'))

    const parsed = parseLog('huge_xcelium', largeRes.text, 'digital')
    assert.equal(parsed.tool, 'xcelium')
    assert.equal(parsed.status, 'unknown')
    assert.equal(parsed.finished, true)
    assert.equal(parsed.warnings, 1)
    assert.equal(parsed.errors, 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('detects omitted errors despite a passing tail', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'orca-scan-'))
  try {
    const file = join(dir, 'middle.log')
    await writeFile(file, 'header\n' + 'padding\n'.repeat(9000) + 'Error-[BAD] broken\n' + 'padding\n'.repeat(9000) + 'TEST PASSED\n')
    const read = await readBoundedLogFile(file, { maxBytes: 1024, headBytes: 256 })
    assert.equal(parseLog('middle', read.text, 'digital').status, 'fail')
  } finally { await rm(dir, { recursive: true, force: true }) }
})
