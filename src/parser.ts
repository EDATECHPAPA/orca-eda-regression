export type Status = 'pass' | 'fail' | 'unknown'
export type Kind = 'digital' | 'spectre' | 'timing' | 'pytest'
export type Tool = 'vcs' | 'xcelium' | 'verilator' | 'spectre' | 'primetime' | 'pytest' | 'questa' | 'unknown'
export type Failure = { severity: 'error' | 'fatal' | 'warning'; line: number; text: string }
export type TimingCheckType = 'setup' | 'hold' | 'max' | 'min'
export type TimingScenario = {
  scenario: string
  mode?: string | null
  corner?: string | null
  checkType?: TimingCheckType | null
  wns: number | null
  tns: number | null
  endpoints: number | null
  path?: string | null
  status: Status
}
export type Result = {
  name: string
  kind: Kind
  tool?: Tool
  status: Status
  finished: boolean
  errors: number
  fatals: number
  warnings: number
  failures: Failure[]
  wns: number | null
  tns: number | null
  endpoints: number | null
  path: string | null
  scenarios?: TimingScenario[]
  passed?: number
  failed?: number
  skipped?: number
  duration?: number | null
  truncated?: boolean
  totalBytes?: number
  endpointsEstimated?: boolean
}

const NUM_RE = '([+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?)'
const WNS_KV_RE = new RegExp(`\\b(?:WNS|Critical Path Slack)\\b\\s*[:=]?\\s*${NUM_RE}`, 'i')
const TNS_KV_RE = new RegExp(`\\b(?:TNS|Total Negative Slack)\\b\\s*[:=]?\\s*${NUM_RE}`, 'i')
const ENDPOINTS_KV_RE = /\b(?:(?:failing|violating)\s+(?:endpoints?|paths?)|(?:number|no\.?)\s+of\s+(?:failing|violating)\s+(?:endpoints?|paths?)|NVP|FEP)\b\s*[:=]?\s*(\d+)/i
const GLOBAL_WNS_RE = new RegExp(`^WNS\\s+${NUM_RE}(?:\\s+|$)`, 'i')
const GLOBAL_TNS_RE = new RegExp(`^TNS\\s+${NUM_RE}(?:\\s+|$)`, 'i')
const GLOBAL_NUM_RE = /^(?:NUM|NVP|FEP)\s+(\d+)(?:\s+|$)/i
const PATH_SLACK_RE = new RegExp(`\\bslack\\s*\\((MET|VIOLATED)\\)\\s*${NUM_RE}`, 'i')
const NUMBER_TOKEN_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/

function roundMetric(value: number): number {
  return Number(value.toFixed(6))
}

function minNullable(cur: number | null, next: number): number {
  return cur === null ? next : Math.min(cur, next)
}

function maxNullable(cur: number | null, next: number): number {
  return cur === null ? next : Math.max(cur, next)
}

function detectTool(text: string, kind: Kind): Tool {
  if (kind === 'pytest') return 'pytest'
  if (kind === 'spectre') {
    return /\bspectre\b|\((?:SPECTRE|CMI|SFE)-\d+\)/i.test(text) ? 'spectre' : 'unknown'
  }
  if (kind === 'timing') {
    return /\bPrimeTime\b|\bpt_shell\b|\bDesign Compiler\b|\bdc_shell\b|\bReport\s*:\s*(?:timing|qor|global_timing|constraint)\b|\bScenario\b|\bCritical Path Slack\b|\bslack\s*\((?:MET|VIOLATED)\)|\bWNS\b/i.test(text)
      ? 'primetime'
      : 'unknown'
  }
  if (/\b(?:Questa(?:Sim)?|ModelSim|vsim|vlog|vcom)\b/i.test(text)) return 'questa'
  if (/\b(?:xrun|xmsim|xmelab|xmvlog|xmvhdl|xcelium|irun|ncsim)\b|\*[EFWN],[A-Z0-9_]+/i.test(text)) {
    return 'xcelium'
  }
  if (/\bVerilator\b|%Error(?:-|\s*:)|%Warning(?:-|\s*:)|%Fatal(?:-|\s*:)|\*-\*\s*All Finished\s*\*-\*|Verilog \$(?:finish|fatal)/i.test(text)) {
    return 'verilator'
  }
  if (/\bChronologic VCS\b|V\s+C\s+S\s+S\s+i\s+m\s+u\s+l\s+a\s+t\s+i\s+o\s+n|\b(?:Error|Warning|Fatal)-\[|\bUVM_(?:INFO|WARNING|ERROR|FATAL)\b|\bsimv\b/i.test(text)) {
    return 'vcs'
  }
  return 'unknown'
}

/** Parse one complete or bounded log. Unknown/incomplete runs are never assumed to pass. */
export function parseLog(name: string, text: string, kind: Kind): Result {
  const result = kind === 'pytest' ? parsePytest(name, text)
    : kind === 'timing' ? parseTiming(name, text) : parseSimulation(name, text, kind)
  if (/Error-\[SCAN\]/.test(text)) {
    result.status = 'fail'
    if (!result.errors && !result.fatals) result.errors = 1
  }
  if (/\[orca-eda-regression:\s*truncated\b/i.test(text)) {
    result.truncated = true
    if (result.status === 'pass') result.status = 'unknown'
  }
  return result
}

function parseSimulation(name: string, text: string, kind: 'digital' | 'spectre'): Result {
  const tool = detectTool(text, kind)
  const lines = text.split(/\r?\n/)
  const failures: Failure[] = []
  let errors = 0, fatals = 0, warnings = 0
  const counts = { error: 0, fatal: 0, warning: 0 }
  let uvmErrorSummarySeen = false
  let uvmFatalSummarySeen = false
  let explicitZeroSummarySeen = false
  let passed = false, failed = false, finished = false
  let prevVcsDiagnostic = false

  for (const [index, raw] of lines.entries()) {
    const line = raw.trim()
    const isIndented = /^\s+/.test(raw)
    if (!line || /^\[orca-eda-regression:\s*truncated\b/i.test(line)) {
      prevVcsDiagnostic = false
      continue
    }
    if (prevVcsDiagnostic && isIndented) {
      continue
    }
    prevVcsDiagnostic = false

    // UVM Report Catcher summary lines (e.g. "Number of demoted UVM_FATAL reports : 0")
    if (/^Number of (?:demoted|caught) UVM_(?:FATAL|ERROR|WARNING|INFO) reports\s*:\s*\d+/i.test(line)) {
      continue
    }

    // UVM Report Summary severity counts
    const uvmCount = line.match(/\b(UVM_ERROR|UVM_FATAL|UVM_WARNING|UVM_INFO)\s*:\s*(\d+)\s*$/i)
    if (uvmCount) {
      const tag = uvmCount[1].toUpperCase()
      const n = Number(uvmCount[2])
      if (tag === 'UVM_ERROR') { counts.error = Math.max(counts.error, n); uvmErrorSummarySeen = true }
      else if (tag === 'UVM_FATAL') { counts.fatal = Math.max(counts.fatal, n); uvmFatalSummarySeen = true }
      else if (tag === 'UVM_WARNING') { counts.warning = Math.max(counts.warning, n) }
      continue
    }

    // Verilator exiting / command-failed wrapper lines (avoid double-counting individual %Error diagnostics)
    const verilatorExit = line.match(/^%Error:\s*Exiting due to\s+(\d+)\s+error\(s\)/i)
    if (verilatorExit) {
      counts.error = Math.max(counts.error, Number(verilatorExit[1]))
      failed = true
      continue
    }
    if (/^%Error:\s*Command Failed\b/i.test(line)) {
      failed = true
      continue
    }

    // Check completion signals before skipping summary lines
    if (
      /\$finish\b/i.test(line) ||
      /V\s+C\s+S\s+S\s+i\s+m\s+u\s+l\s+a\s+t\s+i\s+o\s+n\s+R\s+e\s+p\s+o\s+r\s+t/i.test(line) ||
      /simulation\s+(?:is\s+)?(?:finished|complete(?:d)?)/i.test(line) ||
      /\*-\*\s*All Finished\s*\*-\*/i.test(line) ||
      /TOOL:\s*(?:xrun|xmsim)\b.*\bExiting\b/i.test(line) ||
      /spectre\b.*(?:finished|completed|completes\s+with)/i.test(line)
    ) {
      finished = true
    }

    // Check explicit pass/fail markers (including inside UVM_INFO / *N lines)
    if (
      /\b(?:test|simulation|regression|verification|run)\s*(?:status\s*[:=]\s*|result\s*[:=]\s*|[:=]\s*)?(?:pass(?:ed)?|success(?:ful)?)\b/i.test(line) ||
      /\b(?:TEST_PASS(?:ED)?|ALL TESTS? PASSED|UVM TEST PASSED|ALL CHECKS PASSED)\b/i.test(line) ||
      /^(?:PASS|PASSED|STATUS\s*[:=]\s*PASS(?:ED)?|RESULT\s*[:=]\s*PASS(?:ED)?)\b/i.test(line) ||
      /\*-\*\s*All Finished\s*\*-\*/i.test(line)
    ) {
      passed = true
    }
    if (
      /\b(?:test|simulation|regression|verification|run)\s*(?:status\s*[:=]\s*|result\s*[:=]\s*|[:=]\s*)?fail(?:ed|ure)?\b/i.test(line) ||
      /\b(?:TEST_FAIL(?:ED)?|UVM TEST FAILED)\b/i.test(line) ||
      /^(?:FAIL|FAILED|STATUS\s*[:=]\s*FAIL(?:ED)?|RESULT\s*[:=]\s*FAIL(?:ED)?)\b/i.test(line) ||
      /\bspectre\s+terminated\s+prematurely\b/i.test(line) ||
      /\bAborting\.\.\./i.test(line) ||
      /%Error:\s*Command Failed/i.test(line)
    ) {
      failed = true
    }

    // Spectre summary lines (e.g. "spectre completes with 0 errors, 2 warnings, and 4 notices." or "1 error, 2 warnings")
    const spectreSummary = kind === 'spectre' ? line.match(/\b(\d+)\s+(errors?|warnings?|fatals?)\b/ig) : null
    if (spectreSummary) {
      for (const part of spectreSummary) {
        const m = part.match(/(\d+)\s+(error|warning|fatal)/i)
        if (!m) continue
        const key = m[2].toLowerCase() as keyof typeof counts
        counts[key] = Math.max(counts[key], Number(m[1]))
      }
      continue
    }

    // Generic tool summary count lines (e.g. "xrun: 0 errors, 2 warnings" or "Errors: 0, Warnings: 1")
    const toolCountSummary = line.match(/^(?:(?:xrun|xmsim|xmelab|xmvlog|xmvhdl|vcs|simv)\s*:\s*)?(?:total\s+)?errors?\s*[:=]\s*(\d+)(?:\s*[,;]\s*warnings?\s*[:=]\s*(\d+))?(?:\s*[,;]\s*fatals?\s*[:=]\s*(\d+))?\s*$/i)
    if (toolCountSummary) {
      const e = Number(toolCountSummary[1])
      counts.error = Math.max(counts.error, e)
      if (toolCountSummary[2] !== undefined) counts.warning = Math.max(counts.warning, Number(toolCountSummary[2]))
      if (toolCountSummary[3] !== undefined) counts.fatal = Math.max(counts.fatal, Number(toolCountSummary[3]))
      if (e === 0 && (toolCountSummary[3] === undefined || Number(toolCountSummary[3]) === 0)) {
        explicitZeroSummarySeen = true
      }
      continue
    }

    // Explicit info / notice lines never count as errors or warnings
    const isInfoLine = /^(?:UVM_INFO\b|Information:|Note:|Notice from spectre\b|(?:xrun|xmsim|xmelab|xmvlog|xmvhdl|irun|ncsim):\s*\*N,|\*N,)/i.test(line)
    if (isInfoLine) continue

    let severity: Failure['severity'] | null = null
    let explicitToolTag = false

    if (
      /(?:^|\s)#?\s*\*\*\s*Fatal:|\bUVM_FATAL\b|%Fatal(?:-|\s*:|\b)|\bFatal-\[|\*F,[A-Z0-9_]+|\bFATAL\s*\([A-Z]+-\d+\)|\bVerilog \$fatal\b/i.test(line)
    ) {
      severity = 'fatal'
      explicitToolTag = true
    } else if (
      /(?:^|\s)#?\s*\*\*\s*Error:|\bUVM_ERROR\b|%Error(?:-|\s*:|\b)|\bError-\[|\*E,[A-Z0-9_]+|\bERROR\s*\([A-Z]+-\d+\)|^Error(?:\s+found by spectre)?\s*:/i.test(line)
    ) {
      severity = 'error'
      explicitToolTag = true
    } else if (
      /(?:^|\s)#?\s*\*\*\s*Warning:|\bUVM_WARNING\b|%Warning(?:-|\s*:|\b)|\bWarning-\[|\*W,[A-Z0-9_]+|\bWARNING\s*\([A-Z]+-\d+\)|^Warning\s*:/i.test(line)
    ) {
      severity = 'warning'
      explicitToolTag = true
    } else if (/\bfatal(?:\s+error)?\b|\bterminated prematurely due to fatal error\b/i.test(line)) {
      severity = 'fatal'
    } else if (
      /convergence (?:failure|failed)|failed to converge|no convergence achieved|(?:internal\s+)?time\s*step too small|singular matrix|\bassertion\s+failed\b|\bSVA\s+error\b|started at\s+\S+\s+failed at\s+\S+|\berror\b/i.test(line)
    ) {
      severity = 'error'
    } else if (/\bwarning\b/i.test(line)) {
      severity = 'warning'
    }

    if (
      severity &&
      !explicitToolTag &&
      /\b(?:(?:0|no|zero)\s+(?:errors?|warnings?|fatals?)|without\s+(?:any\s+)?(?:errors?|warnings?)|(?:errors?|warnings?|fatals?)\s*[:=]\s*0\b|error[_\s]?count\s*[:=]\s*0\b|error-free)\b/i.test(line)
    ) {
      severity = null
    }

    if (severity) {
      if (/^(?:Error|Warning|Fatal)-\[/i.test(line)) prevVcsDiagnostic = true
      failures.push({ severity, line: index + 1, text: line.slice(0, 500) })
      if (severity === 'error') errors++
      else if (severity === 'fatal') fatals++
      else warnings++
    }
  }

  errors = Math.max(errors, counts.error)
  fatals = Math.max(fatals, counts.fatal)
  warnings = Math.max(warnings, counts.warning)

  const uvmCleanSummary = uvmErrorSummarySeen && uvmFatalSummarySeen && errors === 0 && fatals === 0
  const bad = failed || errors > 0 || fatals > 0
  const status: Status = bad
    ? 'fail'
    : passed ||
        (kind === 'spectre' && finished) ||
        (kind === 'digital' && finished && (uvmCleanSummary || explicitZeroSummarySeen))
      ? 'pass'
      : 'unknown'

  return {
    name,
    kind,
    tool,
    status,
    finished,
    errors,
    fatals,
    warnings,
    failures,
    wns: null,
    tns: null,
    endpoints: null,
    path: null
  }
}

type TableColumn = 'scenario' | 'mode' | 'corner' | 'check' | 'wns' | 'tns' | 'endpoints' | 'status'

function parseMcmmTableHeader(line: string): TableColumn[] | null {
  if (!/\bWNS\b/i.test(line) || !/\b(?:Scenario|Corner)\b/i.test(line)) return null
  // Collapse multi-word column names before tokenizing
  const normalized = line
    .replace(/\bFailing\s+Endpoints?\b/gi, 'ENDPOINTS')
    .replace(/\bViolating\s+(?:Endpoints?|Paths?)\b/gi, 'ENDPOINTS')
    .replace(/\bCheck\s+Type\b/gi, 'CHECK')
    .replace(/\bPath\s+Type\b/gi, 'CHECK')
    .replace(/\bNum(?:ber)?\s+of\s+Viol(?:ations?|ating)?\b/gi, 'ENDPOINTS')
  const rawTokens = normalized.split(/\s+/).filter(Boolean)
  const cols: TableColumn[] = []
  for (const tok of rawTokens) {
    const low = tok.toLowerCase()
    if (low === 'scenario' || low === 'scenarios') cols.push('scenario')
    else if (low === 'mode') cols.push('mode')
    else if (low === 'corner') cols.push('corner')
    else if (low === 'check' || low === 'type' || low === 'analysis') cols.push('check')
    else if (low === 'wns') cols.push('wns')
    else if (low === 'tns') cols.push('tns')
    else if (['endpoints', 'nvp', 'fep', 'num', 'violations', 'failing'].includes(low)) cols.push('endpoints')
    else if (low === 'status' || low === 'result') cols.push('status')
  }
  if (!cols.includes('wns') || (!cols.includes('scenario') && !cols.includes('corner'))) return null
  return cols
}

function normalizeCheckType(raw: string | undefined | null): TimingCheckType | null {
  if (!raw) return null
  const low = raw.toLowerCase()
  if (low === 'setup' || low === 'max') return low === 'setup' ? 'setup' : 'max'
  if (low === 'hold' || low === 'min') return low === 'hold' ? 'hold' : 'min'
  return null
}

function computeScenarioStatus(s: { wns: number | null; tns: number | null; endpoints: number | null }): Status {
  if ((s.wns !== null && s.wns < 0) || (s.tns !== null && s.tns < 0) || (s.endpoints !== null && s.endpoints > 0)) {
    return 'fail'
  }
  if (s.wns !== null || s.tns !== null || s.endpoints !== null) {
    return 'pass'
  }
  return 'unknown'
}

type ScenarioBucket = {
  scenario: string
  mode: string | null
  corner: string | null
  checkType: TimingCheckType | null
  wns: number | null
  tns: number | null
  endpoints: number | null
  path: string | null
  pathSlack: number | null
}

function parseTiming(name: string, text: string): Result {
  const tool = detectTool(text, 'timing')
  const lines = text.split(/\r?\n/)
  const failures: Failure[] = []
  let errors = 0, fatals = 0, warnings = 0
  let passed = false, failed = false, finished = false, noViolationsSeen = false

  // Non-scenario / global fallback metrics
  let globalWns: number | null = null
  let globalTns: number | null = null
  let globalEndpoints: number | null = null
  let globalPath: string | null = null
  let globalPathSlack: number | null = null
  const violatedEndpoints = new Set<string>()
  let currentEndpoint: string | null = null
  let summaryWns: number | null = null

  // Per-scenario buckets keyed by `${scenario}::${checkType ?? ''}`
  const scenarioOrder: string[] = []
  const scenarioMap = new Map<string, ScenarioBucket>()
  let activeScenarioName: string | null = null
  let activeMode: string | null = null
  let activeCorner: string | null = null
  let activeCheckType: TimingCheckType | null = null
  let activeTableCols: TableColumn[] | null = null

  let currentStartpoint: string | null = null
  let currentPath: string | null = null

  const getOrCreateBucket = (
    scenario: string,
    checkType: TimingCheckType | null,
    mode?: string | null,
    corner?: string | null
  ): ScenarioBucket => {
    // If an untyped bucket exists for this scenario and we now have a checkType, upgrade it if it has no metrics yet
    const untypedKey = `${scenario}::`
    const key = `${scenario}::${checkType ?? ''}`
    if (checkType && scenarioMap.has(untypedKey)) {
      const existing = scenarioMap.get(untypedKey)!
      if (existing.wns === null && existing.tns === null && existing.endpoints === null) {
        scenarioMap.delete(untypedKey)
        const idx = scenarioOrder.indexOf(untypedKey)
        if (idx >= 0) scenarioOrder.splice(idx, 1)
        existing.checkType = checkType
        if (mode) existing.mode = mode
        if (corner) existing.corner = corner
        scenarioMap.set(key, existing)
        scenarioOrder.push(key)
        return existing
      }
    }
    let bucket = scenarioMap.get(key)
    if (!bucket) {
      bucket = {
        scenario,
        mode: mode ?? null,
        corner: corner ?? null,
        checkType,
        wns: null,
        tns: null,
        endpoints: null,
        path: null,
        pathSlack: null
      }
      scenarioMap.set(key, bucket)
      scenarioOrder.push(key)
    } else {
      if (mode && !bucket.mode) bucket.mode = mode
      if (corner && !bucket.corner) bucket.corner = corner
    }
    return bucket
  }

  const recordMetric = (
    metric: { wns?: number; tns?: number; endpoints?: number; path?: string; slack?: number },
    overrideCheckType?: TimingCheckType | null
  ) => {
    const check = overrideCheckType !== undefined ? overrideCheckType : activeCheckType
    if (activeScenarioName) {
      const bucket = getOrCreateBucket(activeScenarioName, check, activeMode, activeCorner)
      if (metric.wns !== undefined) bucket.wns = minNullable(bucket.wns, metric.wns)
      if (metric.tns !== undefined) bucket.tns = minNullable(bucket.tns, metric.tns)
      if (metric.endpoints !== undefined) bucket.endpoints = maxNullable(bucket.endpoints, metric.endpoints)
      if (metric.path) {
        if (bucket.path === null || (metric.slack !== undefined && (bucket.pathSlack === null || metric.slack < bucket.pathSlack))) {
          bucket.path = metric.path
          if (metric.slack !== undefined) bucket.pathSlack = metric.slack
        }
      }
    } else {
      if (metric.wns !== undefined) {
        if (metric.slack === undefined) summaryWns = minNullable(summaryWns, metric.wns)
        globalWns = minNullable(globalWns, metric.wns)
      }
      if (metric.tns !== undefined) globalTns = minNullable(globalTns, metric.tns)
      if (metric.endpoints !== undefined) globalEndpoints = maxNullable(globalEndpoints, metric.endpoints)
      if (metric.path) {
        if (globalPath === null || (metric.slack !== undefined && (globalPathSlack === null || metric.slack < globalPathSlack))) {
          globalPath = metric.path
          if (metric.slack !== undefined) globalPathSlack = metric.slack
        }
      }
    }
  }

  for (const [index, raw] of lines.entries()) {
    const line = raw.trim()
    if (!line) {
      activeTableCols = null
      continue
    }
    if (/^\[orca-eda-regression:\s*truncated\b/i.test(line)) continue

    // Check MCMM table header
    const tableCols = parseMcmmTableHeader(line)
    if (tableCols) {
      activeTableCols = tableCols
      continue
    }

    // Handle MCMM table rows
    if (activeTableCols) {
      if (/^[-=*]+$/.test(line)) continue
      const tokens = line.split(/\s+/).filter(Boolean)
      const wnsIdx = activeTableCols.indexOf('wns')
      if (tokens.length >= activeTableCols.length && NUMBER_TOKEN_RE.test(tokens[wnsIdx])) {
        const scenarioIdx = activeTableCols.indexOf('scenario')
        const cornerIdx = activeTableCols.indexOf('corner')
        const modeIdx = activeTableCols.indexOf('mode')
        const checkIdx = activeTableCols.indexOf('check')
        const tnsIdx = activeTableCols.indexOf('tns')
        const epIdx = activeTableCols.indexOf('endpoints')
        const scenarioName = tokens[scenarioIdx >= 0 ? scenarioIdx : cornerIdx]
        const wnsVal = Number(tokens[wnsIdx])
        const tnsVal = tnsIdx >= 0 && NUMBER_TOKEN_RE.test(tokens[tnsIdx]) ? Number(tokens[tnsIdx]) : null
        const epVal = epIdx >= 0 && /^\d+$/.test(tokens[epIdx]) ? Number(tokens[epIdx]) : null

        if (/^(?:all|total|overall|summary|design)$/i.test(scenarioName)) {
          globalWns = minNullable(globalWns, wnsVal)
          if (tnsVal !== null) globalTns = minNullable(globalTns, tnsVal)
          if (epVal !== null) globalEndpoints = maxNullable(globalEndpoints, epVal)
          continue
        }

        const check = checkIdx >= 0 ? normalizeCheckType(tokens[checkIdx]) : null
        const mode = modeIdx >= 0 ? tokens[modeIdx] : null
        const corner = cornerIdx >= 0 ? tokens[cornerIdx] : null
        const bucket = getOrCreateBucket(scenarioName, check, mode, corner)
        bucket.wns = minNullable(bucket.wns, wnsVal)
        if (tnsVal !== null) bucket.tns = minNullable(bucket.tns, tnsVal)
        if (epVal !== null) bucket.endpoints = maxNullable(bucket.endpoints, epVal)
        continue
      } else {
        activeTableCols = null
      }
    }

    // Section-based scenario header (e.g. "Scenario 'func_ssg_0p72v_125c'", "Scenario: func_ssg (mode: func, corner: ssg)", "current_scenario ...")
    const scenMatch =
      line.match(/^(?:===\s*)?Scenario\s*[:=]?\s*['"]?([A-Za-z0-9_./:-]+)['"]?(?:\s*\(([^)]+)\))?(?:\s*===)?\s*$/i) ??
      line.match(/^current_scenario\s+['"]?([A-Za-z0-9_./:-]+)['"]?/i)
    if (scenMatch && !/^(?:name|summary|report)$/i.test(scenMatch[1])) {
      activeScenarioName = scenMatch[1]
      activeMode = null
      activeCorner = null
      activeCheckType = null
      const meta = scenMatch[2] ?? ''
      const modeMatch = meta.match(/\bmode\s*[:=]\s*([A-Za-z0-9_.-]+)/i)
      const cornerMatch = meta.match(/\bcorner\s*[:=]\s*([A-Za-z0-9_.-]+)/i)
      const checkMatch = meta.match(/\b(?:check|type)\s*[:=]\s*(setup|hold|max|min)\b/i)
      if (modeMatch) activeMode = modeMatch[1]
      if (cornerMatch) activeCorner = cornerMatch[1]
      if (checkMatch) activeCheckType = normalizeCheckType(checkMatch[1])
      getOrCreateBucket(activeScenarioName, activeCheckType, activeMode, activeCorner)
      continue
    }

    // Check type section markers
    if (/^Setup\s+violations?\b/i.test(line) || /^Path Type:\s*max\b/i.test(line)) {
      activeCheckType = 'setup'
    } else if (/^Hold\s+violations?\b/i.test(line) || /^Path Type:\s*min\b/i.test(line)) {
      activeCheckType = 'hold'
    }

    // "No setup violations found." / "No hold violations found." / "No violations found."
    const noViol = line.match(/^No\s+(setup|hold|max|min)?\s*violations?\s+found\.?$/i)
    if (noViol) {
      noViolationsSeen = true
      const check = normalizeCheckType(noViol[1]) ?? activeCheckType
      if (activeScenarioName) {
        const bucket = getOrCreateBucket(activeScenarioName, check, activeMode, activeCorner)
        if (bucket.wns === null) bucket.wns = 0
        if (bucket.tns === null) bucket.tns = 0
        if (bucket.endpoints === null) bucket.endpoints = 0
      } else {
        if (globalWns === null) globalWns = 0
        if (globalTns === null) globalTns = 0
        if (globalEndpoints === null) globalEndpoints = 0
      }
      continue
    }

    // Completion / pass / fail markers
    if (/^(?:pt_shell|dc_shell)?>?\s*(?:exit|quit)\b|Memory usage for this session|Thank you for using PrimeTime/i.test(line)) {
      finished = true
    }
    if (/\b(?:timing|sta|test|check)\s*(?:status\s*[:=]\s*|[:=]\s*)?(?:pass(?:ed)?|clean|met)\b/i.test(line)) {
      passed = true
    }
    if (/\b(?:timing|sta|test|check)\s*(?:status\s*[:=]\s*|[:=]\s*)?fail(?:ed|ure)?\b/i.test(line)) {
      failed = true
    }

    // Diagnostics (skip PrimeTime Information: lines)
    if (!/^(?:Information|Note)\s*:/i.test(line)) {
      let severity: Failure['severity'] | null = null
      let explicitTag = false
      if (/^Fatal(?:\s*\([A-Z0-9_-]+\))?\s*:|\bfatal\s+error\b/i.test(line)) {
        severity = 'fatal'
        explicitTag = true
      } else if (/^Error(?:\s*\([A-Z0-9_-]+\))?\s*:/i.test(line)) {
        severity = 'error'
        explicitTag = true
      } else if (/^Warning(?:\s*\([A-Z0-9_-]+\))?\s*:/i.test(line)) {
        severity = 'warning'
        explicitTag = true
      } else if (/\berror\b/i.test(line)) {
        severity = 'error'
      } else if (/\bwarning\b/i.test(line)) {
        severity = 'warning'
      }
      if (
        severity &&
        !explicitTag &&
        /\b(?:(?:0|no)\s+(?:errors?|warnings?|fatals?)|(?:errors?|warnings?|fatals?)\s*[:=]\s*0\b)/i.test(line)
      ) {
        severity = null
      }
      if (severity) {
        failures.push({ severity, line: index + 1, text: line.slice(0, 500) })
        if (severity === 'error') errors++
        else if (severity === 'fatal') fatals++
        else warnings++
      }
    }

    // Global timing table rows (report_global_timing)
    const gw = line.match(GLOBAL_WNS_RE)
    if (gw) {
      recordMetric({ wns: Number(gw[1]) })
      continue
    }
    const gt = line.match(GLOBAL_TNS_RE)
    if (gt) {
      recordMetric({ tns: Number(gt[1]) })
      continue
    }
    const gn = line.match(GLOBAL_NUM_RE)
    if (gn) {
      recordMetric({ endpoints: Number(gn[1]) })
      continue
    }

    // Key-value / report_qor lines (may contain WNS, TNS, endpoints on the same line)
    const lineCheckOverride = /\(\s*Hold\s*\)/i.test(line)
      ? 'hold'
      : /\(\s*Setup\s*\)/i.test(line)
        ? 'setup'
        : undefined
    const wnsKv = line.match(WNS_KV_RE)
    const tnsKv = line.match(TNS_KV_RE)
    const epKv = line.match(ENDPOINTS_KV_RE)
    if (wnsKv || tnsKv || epKv) {
      recordMetric(
        {
          wns: wnsKv ? Number(wnsKv[1]) : undefined,
          tns: tnsKv ? Number(tnsKv[1]) : undefined,
          endpoints: epKv ? Number(epKv[1]) : undefined
        },
        lineCheckOverride
      )
    }

    // Path startpoint / endpoint / slack (report_timing)
    const sp = line.match(/^Startpoint:\s*(.+)/i)
    if (sp) {
      currentStartpoint = sp[1].trim()
      currentPath = null
      currentEndpoint = null
    }
    const ep = line.match(/^Endpoint:\s*(.+)/i)
    if (ep && currentStartpoint) {
      currentEndpoint = ep[1].trim().split(/\s+/)[0]
      currentPath = `${currentStartpoint} → ${ep[1].trim()}`
      recordMetric({ path: currentPath })
    }
    const sl = line.match(PATH_SLACK_RE)
    if (sl) {
      const slackVal = Number(sl[2])
      const violated = sl[1].toUpperCase() === 'VIOLATED' || slackVal < 0
      if (violated) {
        if (currentEndpoint) violatedEndpoints.add(currentEndpoint)
      }
      recordMetric({
        wns: slackVal,
        path: currentPath ?? undefined,
        slack: slackVal
      })
    }
  }

  // Finalize MCMM scenarios (only include scenarios that actually captured metrics)
  const scenarios: TimingScenario[] = []
  for (const key of scenarioOrder) {
    const b = scenarioMap.get(key)!
    if (b.wns === null && b.tns === null && b.endpoints === null) continue
    const scenarioEntry: TimingScenario = {
      scenario: b.scenario,
      wns: b.wns,
      tns: b.tns,
      endpoints: b.endpoints,
      status: computeScenarioStatus(b)
    }
    if (b.mode) scenarioEntry.mode = b.mode
    if (b.corner) scenarioEntry.corner = b.corner
    if (b.checkType) scenarioEntry.checkType = b.checkType
    if (b.path) scenarioEntry.path = b.path
    scenarios.push(scenarioEntry)
  }

  // Aggregate overall metrics
  let wns: number | null = globalWns
  let tns: number | null = globalTns
  let endpoints: number | null = globalEndpoints
  let path: string | null = globalPath

  if (scenarios.length > 0) {
    let aggWns: number | null = null
    let aggTns: number | null = null
    let aggEndpoints: number | null = null
    let worstPath: string | null = null
    let worstScenarioWns: number | null = null

    for (const s of scenarios) {
      if (s.wns !== null) {
        aggWns = minNullable(aggWns, s.wns)
        if (s.path && (worstScenarioWns === null || s.wns < worstScenarioWns)) {
          worstScenarioWns = s.wns
          worstPath = s.path
        }
      }
      if (s.tns !== null) {
        if (aggTns === null) aggTns = s.tns < 0 ? s.tns : 0
        else if (s.tns < 0) aggTns = roundMetric(aggTns + s.tns)
      }
      if (s.endpoints !== null) {
        aggEndpoints = (aggEndpoints ?? 0) + s.endpoints
      }
      if (!worstPath && s.path) worstPath = s.path
    }

    if (aggWns !== null) wns = wns === null ? aggWns : Math.min(wns, aggWns)
    if (aggTns !== null && tns === null) tns = aggTns
    if (aggEndpoints !== null && endpoints === null) endpoints = aggEndpoints
    if (worstPath) path = worstPath
  } else if (violatedEndpoints.size > 0 && endpoints === null) {
    endpoints = violatedEndpoints.size
  }
  if (summaryWns !== null) wns = summaryWns

  const anyScenarioFailed = scenarios.some(s => s.status === 'fail')
  const anyScenarioPassed = scenarios.some(s => s.status === 'pass')
  const bad =
    failed ||
    errors > 0 ||
    fatals > 0 ||
    anyScenarioFailed ||
    (wns !== null && wns < 0) ||
    (tns !== null && tns < 0) ||
    (endpoints !== null && endpoints > 0)
  const hasTimingEvidence =
    passed || noViolationsSeen || anyScenarioPassed || wns !== null || tns !== null || endpoints !== null
  const status: Status = bad ? 'fail' : hasTimingEvidence ? 'pass' : 'unknown'

  const result: Result = {
    name,
    kind: 'timing',
    tool,
    status,
    finished: finished || hasTimingEvidence,
    errors,
    fatals,
    warnings,
    failures,
    wns,
    tns,
    endpoints,
    path
  }
  if (globalEndpoints === null && scenarios.length === 0 && violatedEndpoints.size > 0) result.endpointsEstimated = true
  if (scenarios.length > 0) {
    result.scenarios = scenarios
  }
  return result
}

function parsePytest(name: string, text: string): Result {
  const failures: Failure[] = []
  let passed = 0, failed = 0, skipped = 0, warnings = 0, duration: number | null = null, finished = false
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim()
    const summary = line.match(/^(?:=+\s*)?((?:\d+\s+(?:passed|failed|skipped|warnings?|errors?)(?:,\s*)?)+)\s+in\s+([\d.]+)s(?:\s|=|$)/i)
    if (summary) {
      finished = true; duration = Number(summary[2])
      for (const match of summary[1].matchAll(/(\d+)\s+(passed|failed|skipped|warnings?|errors?)/gi)) {
        const n = Number(match[1]), type = match[2].toLowerCase()
        if (type === 'passed') passed = n; else if (type === 'failed' || type.startsWith('error')) failed += n; else if (type === 'skipped') skipped = n; else warnings = n
      }
    }
    if (/^_+\s*.+(?:::|test_).+?\s*_+$/.test(line) || /^(?:E\s+)?AssertionError(?::|$)/.test(line) || /^FAILED\s+\S+/.test(line)) {
      failures.push({ severity: 'error', line: index + 1, text: line.slice(0, 500) })
    }
  }
  return {
    name,
    kind: 'pytest',
    tool: 'pytest',
    status: failed || failures.length ? 'fail' : finished && passed > 0 ? 'pass' : 'unknown',
    finished,
    errors: failed,
    fatals: 0,
    warnings,
    failures,
    wns: null,
    tns: null,
    endpoints: null,
    path: null,
    passed,
    failed,
    skipped,
    duration
  }
}
