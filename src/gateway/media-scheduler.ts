type Entry = {primary: boolean; owner: string; job: string; kind: string; signal?: AbortSignal; resolve: (release: () => void) => void; reject: (e: unknown) => void; abort: () => void}
const limit = (name: string, fallback: number) => Math.max(1, Math.min(64, Number(process.env[name]) || fallback))
/** Shared by all canvas users and both media kinds in this server process. */
export class MediaScheduler {
  private queue: Entry[] = []
  private owners = new Map<string, number>()
  private jobs = new Map<string, number>()
  private primaries = new Map<string, number>()
  private active = 0
  private videos = 0
  private served = new Map<string, number>()
  private sequence = 0
  readonly total: number
  readonly perOwner: number
  readonly videoLimit: number
  readonly perJob: number
  constructor(total = 12, perOwner = 4, videoLimit = 8, perJob = 2) {
    this.total = total; this.perOwner = perOwner; this.videoLimit = videoLimit; this.perJob = perJob
  }
  snapshot() { return {active: this.active, videos: this.videos, waiting: this.queue.length, users: this.owners.size, limits: {total: this.total, perUser: this.perOwner, videos: this.videoLimit, perJob: this.perJob}} }
  acquire(owner: string, job: string, kind: string, signal?: AbortSignal, primary = false): Promise<() => void> {
    signal?.throwIfAborted()
    return new Promise((resolve, reject) => {
      const entry: Entry = {primary, owner, job, kind, signal, resolve, reject, abort: () => {
        const at = this.queue.indexOf(entry)
        if (at >= 0) this.queue.splice(at, 1)
        reject(signal?.reason); this.drain()
      }}
      signal?.addEventListener('abort', entry.abort, {once: true})
      this.queue.push(entry); this.drain()
    })
  }
  private drain() {
    while (this.active < this.total) {
      // One linear scan; no sorting/allocation proportional to the waiting queue.
      let e: Entry | undefined
      for (const candidate of this.queue) {
        const load = this.owners.get(candidate.owner) || 0
        if (load >= this.perOwner || (this.jobs.get(candidate.job) || 0) >= this.perJob
          || (candidate.kind === 'videos' && this.videos >= this.videoLimit)
          || (candidate.primary && this.primaries.has(candidate.job))) continue
        if (!e || load < (this.owners.get(e.owner) || 0)
          || (load === (this.owners.get(e.owner) || 0) && (this.served.get(candidate.owner) || 0) < (this.served.get(e.owner) || 0))) e = candidate
      }
      if (!e) return
      this.queue.splice(this.queue.indexOf(e), 1)
      e.signal?.removeEventListener('abort', e.abort)
      this.served.set(e.owner, ++this.sequence); this.active++; if (e.kind === 'videos') this.videos++
      this.owners.set(e.owner, (this.owners.get(e.owner) || 0) + 1)
      if (e.primary) this.primaries.set(e.job, 1)
      this.jobs.set(e.job, (this.jobs.get(e.job) || 0) + 1)
      let released = false
      e.resolve(() => {
        if (released) return
        released = true; if (e.primary) this.primaries.delete(e.job); this.active--; if (e.kind === 'videos') this.videos--
        for (const [map, key] of [[this.owners, e.owner], [this.jobs, e.job]] as const) {
          const n = map.get(key)! - 1; if (n) map.set(key, n); else map.delete(key)
        }
        this.drain()
      })
    }
  }
}
export const mediaScheduler = new MediaScheduler(limit('MEDIA_DOWNLOAD_CONCURRENCY', 12), limit('MEDIA_DOWNLOAD_PER_USER', 4), limit('MEDIA_DOWNLOAD_VIDEOS', 8), limit('MEDIA_DOWNLOAD_PER_JOB', 2))

// Completed files must not queue behind stalled network reads.
export const mediaValidationScheduler = new MediaScheduler(2, 1, 2, 1)
