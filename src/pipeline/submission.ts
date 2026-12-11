import { artifacts, db } from '../db/index.ts'

// Submission has its own deadline, separate from the 24-hour generation wait.
export const SUBMISSION_TIMEOUT_MS = 120_000
export const SUBMISSION_UNCERTAIN = '提交结果未确认：未收到上游任务号，无法确认是否已受理。请联系管理员核对原任务，勿直接重复生成。'
const submitting = new Set<string>()
export const beginSubmission = (id: string) => submitting.add(id)
export const endSubmission = (id: string) => submitting.delete(id)

/** No POST, settlement or refund here. Unknown acceptance remains unknown. */
export function interruptSubmissions(filmId?: string, now = Date.now()): string[] {
  const rows = db.prepare("SELECT id FROM artifacts WHERE kind IN ('image','video') AND status IN ('pending','running') AND jobId IS NULL AND points IS NULL AND createdAt < ? AND (? IS NULL OR filmId = ?)")
    .all(now - SUBMISSION_TIMEOUT_MS, filmId ?? null, filmId ?? null) as {id: string}[]
  const fixed: string[] = []
  for (const {id} of rows) {
    if (submitting.has(id)) continue
    const a = artifacts.get(id)!
    const prior = a.params.submission as Record<string, unknown> | undefined
    const params = {...a.params, submission: {...prior, stage: 'uncertain', at: now, reason: 'interrupted'}}
    const result = db.prepare("UPDATE artifacts SET status='failed',error=?,params=?,updatedAt=? WHERE id=? AND status IN ('pending','running') AND jobId IS NULL AND points IS NULL")
      .run(SUBMISSION_UNCERTAIN, JSON.stringify(params), now, id)
    if (result.changes) fixed.push(id)
  }
  return fixed
}
