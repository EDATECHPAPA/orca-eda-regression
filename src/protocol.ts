import type { Kind, Result } from './parser'
export {}
declare module 'orca' {
  interface PluginRequests {
    'runs.list': { output: { runs: Result[] } }
    'runs.add': { input: { name: string; text: string; kind: Kind }; output: { runs: Result[] } }
    'workspace.scan': { input: { path: string }; output: { files: string[]; truncated: boolean } }
    'workspace.load': { input: { path: string; kind: Kind }; output: { runs: Result[] } }
    'runs.clear': { output: { runs: Result[] } }
  }
  interface PluginPanelEvents { 'runs.changed': { runs: Result[] } }
}
