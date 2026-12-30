export type Status = 'pass' | 'fail' | 'unknown'
export type Kind = 'digital' | 'spectre' | 'timing' | 'pytest'
export type Failure = { severity: 'error' | 'fatal' | 'warning'; line: number; text: string }
export type Result = { name: string; kind: Kind; status: Status; finished: boolean; errors: number; fatals: number; warnings: number; failures: Failure[]; wns: number | null; tns: number | null; endpoints: number | null; path: string | null; passed?: number; failed?: number; skipped?: number; duration?: number | null }

/** Parse one complete log. Unknown/incomplete runs are never assumed to pass. */
export function parseLog(name: string, text: string, kind: Kind): Result {
  if (kind === 'pytest') return parsePytest(name, text)
  const lines = text.split(/\r?\n/)
  const failures: Failure[] = []
  let errors = 0, fatals = 0, warnings = 0
  let counts = { error: 0, fatal: 0, warning: 0 }
  let wns: number | null = null, tns: number | null = null, endpoints: number | null = null
  let path: string | null = null, startpoint: string | null = null
  let passed = false, failed = false, finished = false
  const number = '([+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?)'
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim()
    const count = line.match(/\b(UVM_ERROR|UVM_FATAL|UVM_WARNING)\s*:\s*(\d+)\s*$/i)
    if (count) { const key = count[1].slice(4).toLowerCase() as keyof typeof counts; counts[key] = Number(count[2]); continue }
    const summary = kind === 'spectre' && line.match(/\b(\d+)\s+(errors?|warnings?|fatals?)\b/ig)
    if (summary) for (const part of summary) { const m = part.match(/(\d+)\s+(error|warning|fatal)/i)!; const key = m[2].toLowerCase() as keyof typeof counts; counts[key] = Number(m[1]) }
    let severity: Failure['severity'] | null = null
    if (/\bUVM_FATAL\b|%Fatal\b|\bfatal(?:\s+error)?\b/i.test(line)) severity = 'fatal'
    else if (/\bUVM_ERROR\b|%Error\b|\berror\b|convergence (?:failure|failed)|failed to converge/i.test(line)) severity = 'error'
    else if (/\bUVM_WARNING\b|%Warning\b|\bwarning\b/i.test(line)) severity = 'warning'
    if (summary || /\b(?:0|no)\s+(?:errors?|warnings?|fatals?)\b/i.test(line)) severity = null
    if (severity) { failures.push({ severity, line: index + 1, text: line.slice(0, 500) }); if (severity === 'error') errors++; else if (severity === 'fatal') fatals++; else warnings++ }
    if (/\$finish\b|simulation (?:finished|complete)|spectre.*(?:finished|completed)/i.test(line)) finished = true
    if (/\b(?:test|simulation)\s*(?:status\s*[:=]\s*|[:=]\s*)?(?:pass(?:ed)?|success(?:ful)?)\b/i.test(line)) passed = true
    if (/\b(?:test|simulation)\s*(?:status\s*[:=]\s*|[:=]\s*)?fail(?:ed|ure)?\b/i.test(line)) failed = true
    const a = line.match(new RegExp('\\bWNS\\b\\s*[:=]?\\s*' + number, 'i')); if (a) wns = Number(a[1])
    const b = line.match(new RegExp('\\bTNS\\b\\s*[:=]?\\s*' + number, 'i')); if (b) tns = Number(b[1])
    const c = line.match(/\b(?:failing|violating)\s+endpoints?\s*[:=]?\s*(\d+)|\bnumber of (?:failing|violating) endpoints\s*[:=]?\s*(\d+)/i); if (c) endpoints = Number(c[1] ?? c[2])
    const s = line.match(/^Startpoint:\s*(.+)/i); if (s && !startpoint) startpoint = s[1]
    const e = line.match(/^Endpoint:\s*(.+)/i); if (e && startpoint && !path) path = `${startpoint} → ${e[1]}`
  }
  errors = Math.max(errors, counts.error); fatals = Math.max(fatals, counts.fatal); warnings = Math.max(warnings, counts.warning)
  const bad = failed || errors > 0 || fatals > 0 || (wns !== null && wns < 0) || (tns !== null && tns < 0) || (endpoints !== null && endpoints > 0)
  const status: Status = bad ? 'fail' : passed || (kind === 'timing' && (wns !== null || tns !== null || endpoints !== null)) || (kind === 'spectre' && finished) ? 'pass' : 'unknown'
  return { name, kind, status, finished, errors, fatals, warnings, failures, wns, tns, endpoints, path }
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
    if (/^_+\s*.+(?:::|test_).+?\s*_+$/.test(line) || /^(?:E\s+)?AssertionError(?::|$)/.test(line) || /^FAILED\s+\S+/.test(line)) failures.push({ severity: 'error', line: index + 1, text: line.slice(0, 500) })
  }
  return { name, kind: 'pytest', status: failed || failures.length ? 'fail' : finished && passed > 0 ? 'pass' : 'unknown', finished, errors: failed, fatals: 0, warnings, failures, wns: null, tns: null, endpoints: null, path: null, passed, failed, skipped, duration }
}
