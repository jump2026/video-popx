import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { DATE_RANGES_JS } from '../src/web/date-ranges.ts'

const range=runInNewContext(DATE_RANGES_JS+';queryDateRange')
const cases=[
 ['2026-09-18T04:00:00Z','all','',''],
 ['2026-09-20T15:59:59Z','today','2026-09-20','2026-09-20'],
 ['2026-09-20T16:00:00Z','today','2026-09-21','2026-09-21'],
 ['2026-09-20T16:00:00Z','yesterday','2026-09-20','2026-09-20'],
 ['2026-09-20T15:59:59Z','week','2026-09-14','2026-09-20'],
 ['2026-09-20T16:00:00Z','week','2026-09-21','2026-09-21'],
 ['2026-09-20T16:00:00Z','lastWeek','2026-09-14','2026-09-20'],
 ['2026-09-18T04:00:00Z','month','2026-09-01','2026-09-18'],
 ['2026-01-01T04:00:00Z','lastMonth','2025-12-01','2025-12-31'],
 ['2026-01-01T04:00:00Z','lastWeek','2025-12-22','2025-12-28'],
 ['2024-03-01T04:00:00Z','lastMonth','2024-02-01','2024-02-29'],
 ['2025-03-01T04:00:00Z','lastMonth','2025-02-01','2025-02-28'],
 ['2026-01-01T04:00:00Z','yesterday','2025-12-31','2025-12-31'],
]
for(const [now,key,from,to] of cases){
 assert.equal(JSON.stringify(range(key,Date.parse(now!))),JSON.stringify({from,to}),now+' '+key)
}
console.log('PASS: all-time plus 12 Beijing calendar boundaries, Monday/Sunday, leap years and year rollover')
