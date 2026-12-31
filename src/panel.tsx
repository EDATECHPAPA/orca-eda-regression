import { atom, Badge, Button, Heading, Input, plugin, read, Row, Select, set, Stack, Text, Textarea, type PanelContext } from 'orca'
import type { Kind, Result } from './parser'
import './protocol'

const runs = atom<Result[]>([])
const name = atom('')
const log = atom('')
const kind = atom<Kind>('digital')
const filter = atom('')
const error = atom('')
const workspacePath = atom('')
const files = atom<string[]>([])
const scanNote = atom('')

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('runs.changed', value => set(runs, value.runs)))
  void plugin.request('runs.list').then(value => set(runs, value.runs)).catch(e => set(error, String(e)))
}

async function add(): Promise<void> {
  try {
    const value = await plugin.request('runs.add', { name: read(name), text: read(log), kind: read(kind) })
    set(runs, value.runs)
    set(log, '')
    set(error, '')
  } catch (e) {
    set(error, String(e))
  }
}

async function scan(): Promise<void> {
  try {
    const result = await plugin.request('workspace.scan', { path: read(workspacePath) })
    set(files, result.files)
    set(scanNote, result.truncated ? 'Results truncated.' : result.files.length ? '' : 'No log or report files found.')
    set(error, '')
  } catch (e) {
    set(files, [])
    set(error, String(e))
  }
}

async function load(path: string): Promise<void> {
  try {
    const result = await plugin.request('workspace.load', { path, kind: read(kind) })
    set(runs, result.runs)
    set(error, '')
  } catch (e) {
    set(error, String(e))
  }
}

export default function Panel() {
  const items = read(runs)
  const query = read(filter).toLowerCase()
  const failures = items
    .flatMap(run => run.failures.map(f => ({ ...f, run: run.name })))
    .filter(f => `${f.run} ${f.severity} ${f.text}`.toLowerCase().includes(query))
  const summary =
    items
      .filter(r => r.status === 'fail')
      .map(r => {
        const scenarioLines = (r.scenarios ?? [])
          .filter(s => s.status === 'fail')
          .map(s => `  scenario ${s.scenario}${s.checkType ? ` (${s.checkType})` : ''}: WNS ${s.wns ?? '—'}, TNS ${s.tns ?? '—'}, endpoints ${s.endpoints ?? '—'}`)
        const failureLines = r.failures
          .filter(f => f.severity !== 'warning')
          .map(f => `  line ${f.line}: ${f.text}`)
        const details = [...scenarioLines, ...failureLines].join('\n')
        return `${r.name}: FAIL; errors ${r.errors}, fatals ${r.fatals}; WNS ${r.wns ?? '—'}, TNS ${r.tns ?? '—'}${r.path ? `; ${r.path}` : ''}\n${details}`
      })
      .join('\n') || 'No failing runs.'

  return (
    <Stack gap="md">
      <Heading>EDA Regression</Heading>
      <Input label="Run name" value={read(name)} onChange={v => set(name, v)} />
      <Select
        label="Log type"
        value={read(kind)}
        options={[
          { value: 'digital', label: 'Digital simulation' },
          { value: 'spectre', label: 'Spectre' },
          { value: 'timing', label: 'PrimeTime / DC' },
          { value: 'pytest', label: 'pytest' }
        ]}
        onChange={v => set(kind, v as Kind)}
      />
      <Input label="Workspace path" value={read(workspacePath)} onChange={v => set(workspacePath, v)} />
      <Row gap="sm">
        <Button onPress={scan}>Scan workspace</Button>
        <Button onPress={() => load(read(workspacePath))}>Load path</Button>
      </Row>
      {read(scanNote) ? <Text>{read(scanNote)}</Text> : null}
      {read(files).map(file => (
        <Row key={file} gap="sm">
          <Text>{file}</Text>
          <Button onPress={() => load(file)}>Load {file}</Button>
        </Row>
      ))}
      <Textarea label="Log text" value={read(log)} onChange={v => set(log, v)} rows={5} />
      <Row gap="sm">
        <Button onPress={add}>Analyze log</Button>
        <Button
          variant="ghost"
          onPress={async () => {
            const value = await plugin.request('runs.clear')
            set(runs, value.runs)
          }}
        >
          Clear runs
        </Button>
      </Row>
      {read(error) ? <Text tone="danger">{read(error)}</Text> : null}
      <Heading level={2}>Run matrix</Heading>
      {items.length === 0 ? (
        <Text muted>No runs yet. Paste a log to begin.</Text>
      ) : (
        items.map((r, i) => (
          <Stack key={i} gap="xs">
            <Row gap="sm">
              <Text weight="semibold">{r.name}</Text>
              <Badge tone={r.status === 'fail' ? 'danger' : r.status === 'pass' ? 'success' : 'neutral'}>
                {r.truncated && r.status === 'unknown' ? 'INCOMPLETE' : r.status.toUpperCase()}
              </Badge>
            </Row>
            <Text size="xs">
              {r.kind}
              {r.tool && r.tool !== 'unknown' ? ` (${r.tool})` : ''} · errors {r.errors} · fatals {r.fatals} · warnings {r.warnings}
              {r.truncated ? ' · WARNING: sampled log; verdict may be incomplete' : ''}
            </Text>
            {r.kind === 'pytest' ? (
              <Text size="xs">
                passed {r.passed ?? 0} · failed {r.failed ?? 0} · skipped {r.skipped ?? 0} · duration {r.duration ?? '—'}s
              </Text>
            ) : null}
            <Text size="xs">
              WNS: {r.wns ?? '—'} · TNS: {r.tns ?? '—'} · endpoints{r.endpointsEstimated ? ' (estimated from reported paths)' : ''}: {r.endpoints ?? '—'}
            </Text>
            {r.path ? <Text size="xs">Path: {r.path}</Text> : null}
            {r.scenarios && r.scenarios.length > 0 ? (
              <Stack gap="xs">
                {r.scenarios.map((s, si) => (
                  <Text key={si} size="xs">
                    {s.scenario}
                    {s.checkType ? ` [${s.checkType}]` : ''} · {s.status.toUpperCase()} · WNS {s.wns ?? '—'} · TNS {s.tns ?? '—'} · endpoints {s.endpoints ?? '—'}
                  </Text>
                ))}
              </Stack>
            ) : null}
          </Stack>
        ))
      )}
      <Heading level={2}>Failures and warnings</Heading>
      <Input label="Filter failures" value={read(filter)} onChange={v => set(filter, v)} />
      {failures.length ? (
        failures.slice(0, 100).map((f, i) => (
          <Text key={i} size="xs">
            {f.run} · {f.severity} · line {f.line}: {f.text}
          </Text>
        ))
      ) : (
        <Text muted>No matching messages.</Text>
      )}
      <Textarea label="Copyable failure summary" value={summary} rows={5} />
    </Stack>
  )
}
