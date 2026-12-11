/** FIFO admission for CPU analysis. Cancelling queued work never starts its worker. */
export function createAnalysisQueue(concurrency = 2, maxWaiting = 64) {
  if (!Number.isInteger(concurrency) || concurrency < 1 || !Number.isInteger(maxWaiting) || maxWaiting < 0) {
    throw new RangeError('Invalid analysis queue limits')
  }
  type Waiting = { start: () => void; cancel: () => void }
  const waiting: Waiting[] = []
  let active = 0
  function drain() {
    while (active < concurrency && waiting.length) waiting.shift()!.start()
  }
  return async function queued<T>(run: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted()
    if (active >= concurrency && waiting.length >= maxWaiting) throw Error('语音分析排队已满，请稍后重试')
    return new Promise<T>((resolve, reject) => {
      const entry: Waiting = {
        start() {
          signal?.removeEventListener('abort', entry.cancel)
          if (signal?.aborted) { reject(signal.reason); return }
          active++
          // Keep the slot until the actual worker settles, even after cancellation.
          Promise.resolve().then(() => { signal?.throwIfAborted(); return run() })
            .then(resolve, reject).finally(() => { active--; drain() })
        },
        cancel() {
          const index = waiting.indexOf(entry)
          if (index < 0) return
          waiting.splice(index, 1)
          signal?.removeEventListener('abort', entry.cancel)
          reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'))
        },
      }
      if (active < concurrency) entry.start()
      else {
        waiting.push(entry)
        signal?.addEventListener('abort', entry.cancel, { once: true })
        if (signal?.aborted) entry.cancel()
      }
    })
  }
}
