/** Bounded process-local reuse. Each waiter owns its cancellation, not the shared job. */
export function createAnalysisReuse<T>(cacheable: (value: T) => boolean, maxEntries = 32, ttlMs = 30 * 60_000) {
  const cache = new Map<string, { value: T; until: number }>()
  const jobs = new Map<string, { controller: AbortController; promise: Promise<T>; waiters: number }>()
  return async (key: string, run: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> => {
    signal?.throwIfAborted()
    const cached = cache.get(key)
    if (cached && cached.until > Date.now()) {
      cache.delete(key); cache.set(key, cached)
      return structuredClone(cached.value)
    }
    cache.delete(key)
    let job = jobs.get(key)
    if (!job || job.controller.signal.aborted) {
      const controller = new AbortController()
      const fresh = { controller, waiters: 0, promise: null! as Promise<T> }
      fresh.promise = Promise.resolve().then(() => { controller.signal.throwIfAborted(); return run(controller.signal) }).then(value => {
        if (!controller.signal.aborted && cacheable(value) && JSON.stringify(value).length <= 256_000) {
          cache.set(key, { value: structuredClone(value), until: Date.now() + ttlMs })
          while (cache.size > maxEntries) cache.delete(cache.keys().next().value!)
        }
        return value
      }).finally(() => { if (jobs.get(key) === fresh) jobs.delete(key) })
      job = fresh
      jobs.set(key, job)
    }
    const shared = job
    shared.waiters++
    return new Promise<T>((resolve, reject) => {
      let done = false
      const finish = (error: unknown, value?: T) => {
        if (done) return
        done = true
        signal?.removeEventListener('abort', abort)
        shared.waiters--
        if (!shared.waiters && jobs.get(key) === shared) shared.controller.abort(new DOMException('No analysis waiters', 'AbortError'))
        if (error) reject(error)
        else resolve(structuredClone(value!))
      }
      const abort = () => finish(signal?.reason ?? new DOMException('Aborted', 'AbortError'))
      signal?.addEventListener('abort', abort, { once: true })
      shared.promise.then(value => finish(null, value), error => finish(error))
      if (signal?.aborted) abort()
    })
  }
}
