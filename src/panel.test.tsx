import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
test('accepts a log and filters messages', async () => {
 const host = mockHost({requests: {'runs.list': () => ({runs:[]}), 'runs.add': ({name,kind}) => ({runs:[{name,kind,status:'fail',finished:false,errors:1,fatals:0,warnings:0,failures:[{severity:'error',line:1,text:'broken'}],wns:null,tns:null,endpoints:null,path:null}]}), 'runs.clear': () => ({runs:[]})}})
 const view = await mount(panel, {host})
 await view.type({label:'Run name'}, 'smoke')
 await view.type({label:'Log text'}, 'error')
 await view.press({text:'Analyze log'})
 assert.ok(view.find({text:'FAIL'}))
 await view.type({label:'Filter failures'}, 'absent')
 assert.ok(view.find({text:'No matching messages.'}))
 assert.deepEqual(view.errors, [])
 assert.deepEqual(view.refusals, [])
 await view.unmount()
})

test('scans workspace and loads a selected file', async () => {
 const host = mockHost({ requests: { 'runs.list': () => ({ runs: [] }), 'workspace.scan': () => ({ files: ['tests/run.log'], truncated: false }), 'workspace.load': ({path,kind}) => ({ runs: [{ name:path, kind, status:'pass', finished:true, errors:0, fatals:0, warnings:0, failures:[], wns:null, tns:null, endpoints:null, path:null }] }) } })
 const view = await mount(panel, { host })
 await view.press({ text: 'Scan workspace' })
 await view.press({ text: 'Load tests/run.log' })
 assert.ok(view.find({ text: 'PASS' }))
 assert.deepEqual(view.errors, []); assert.deepEqual(view.refusals, [])
 await view.unmount()
})
