/** Actual refresh/reaper functions with controlled I/O; no media generation. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { runInNewContext } from 'node:vm'
const source = readFileSync('src/domain/run.ts', 'utf8')
const start = source.indexOf('export function reapFilmSoon(')
const end = source.indexOf('\n}', start) + 2
let release: () => void = () => {}
const slow = new Promise<void>((r) => { release = r })
let active = 0, peak = 0, expires = 0
const calls: string[] = [], synced: string[] = []
const reap = runInNewContext(stripTypeScriptTypes(source.slice(start, end).replace('export ', '')) + ';reapFilmSoon', {
  lastReap: new Map(), unstickRuns: () => {}, Date,
  artifacts: { unfinished: () => Array.from({ length: 6 }, (_, i) => ({ id: String(i), filmId: 'film' })) },
  collectOne: async (id: string) => {
    calls.push(id); active++; peak = Math.max(peak, active)
    if (id === '0') await slow
    await Promise.resolve()
    active--
    if (id === '2') throw new Error('模拟网络失败')
    return { id }
  },
  syncNodeRun: (a: any) => synced.push(a.id), expireStale: () => { expires++ },
})
reap('film'); reap('film')
await new Promise((r) => setImmediate(r))
assert.equal(calls.length, 6)
assert.equal(peak, 3)
assert.equal(synced.length, 4)
assert.equal(expires, 0)
release(); await new Promise((r) => setImmediate(r))
assert.equal(synced.length, 5)
assert.equal(expires, 1)
const canvas = readFileSync('src/web/canvas.ts', 'utf8')
const a = canvas.indexOf('  let liveTimer = null', canvas.indexOf('async function agtGo('))
const b = canvas.indexOf('\n  try {', a)
const timers: (() => Promise<void>)[] = []
let resolveLoad: () => void = () => {}, loads = 0
const controller = { signal: { aborted: false }, switched: false }
const api = runInNewContext('let dirty=false,toFilm=null,toCanvas=null;' + canvas.slice(a, b) + '\n;({ mark(){liveRevision++;dirty=true;liveKick()}, dirty(){return dirty}, switchFilm(){toFilm="other"} })', {
  controller, AGT_LIVE_REFRESH: 300,
  setTimeout: (fn: () => Promise<void>) => { timers.push(fn); return timers.length },
  load: () => { loads++; return new Promise<void>((r) => { resolveLoad = r }) },
})
api.mark(); const loading = timers.shift()!()
api.mark(); resolveLoad(); await loading
assert.equal(api.dirty(), true, 'Old response must not clear newer completion event')
const fresh = timers.shift()!(); resolveLoad(); await fresh
assert.equal(api.dirty(), false)
api.mark(); controller.switched = true; await timers.shift()!()
assert.equal(loads, 2, 'Detached conversation must not refresh current canvas')
controller.switched = false; api.mark(); api.switchFilm(); await timers.shift()!()
assert.equal(loads, 2)
console.log(JSON.stringify({ passed: true, reaperConcurrency: peak, fastResultsBeforeSlow: 4, refreshRevisionAndNavigation: true, networkRequests: 0 }))
