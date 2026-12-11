import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { resolve } from 'node:path'
import { config } from '../config.ts'

// Callers hold the model-directory lease; one request uses this runtime at a time.
let runtime: ChildProcessWithoutNullStreams | undefined
let idle: ReturnType<typeof setTimeout> | undefined
let pending: { done: () => void; fail: (error: Error) => void } | undefined
let tail = ''

export async function runAudioWorker(input: string, output: string, signal: AbortSignal) {
  signal.throwIfAborted()
  if (pending) throw Error('音源分离运行器忙碌')
  clearTimeout(idle)
  if (!runtime) {
    const child = spawn(config.audioSeparation.python, [resolve('src/pipeline/audio-worker.py'), '--resident', '--output', output, '--models', config.audioSeparation.modelDir], {
      env: { ...process.env, OMP_NUM_THREADS: String(config.audioSeparation.threads), MKL_NUM_THREADS: String(config.audioSeparation.threads), AUDIO_SEPARATION_AUTOCAST: config.audioSeparation.autocast ? '1' : '0', CUDA_VISIBLE_DEVICES: '' },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    runtime = child; tail = ''
    child.stderr.on('data', data => { tail = (tail + data).slice(-4000) })
    const lines = createInterface({ input: child.stdout })
    lines.on('line', line => {
      if (!line.startsWith('POPX_RESULT ')) return
      try {
        const result = JSON.parse(line.slice(12))
        if (result.ok === true) pending?.done()
        else pending?.fail(Error('音源分离处理失败：' + tail.slice(-800)))
      } catch { pending?.fail(Error('音源分离运行器返回无效结果')) }
    })
    child.on('error', error => pending?.fail(error))
    child.stdin.on('error', error => pending?.fail(error))
    child.on('close', () => {
      lines.close()
      if (runtime === child) { runtime = undefined; pending?.fail(Error('音源分离运行器已退出：' + tail.slice(-800))) }
    })
  }
  const child = runtime
  child.ref()
  for (const stream of [child.stdin, child.stdout, child.stderr]) (stream as unknown as { ref(): void }).ref()
  try {
    await new Promise<void>((done, fail) => {
      const abort = () => { signal.removeEventListener('abort', abort); fail(signal.reason ?? Error('已停止')) }
      const finish = (error?: Error) => { signal.removeEventListener('abort', abort); error ? fail(error) : done() }
      pending = { done: () => finish(), fail: error => finish(error) }
      signal.addEventListener('abort', abort, { once: true })
      child.stdin.write(JSON.stringify({ input, output }) + '\n')
    })
  } catch (error) {
    if (runtime === child) runtime = undefined
    if (child.exitCode === null && child.signalCode === null) await new Promise<void>(done => {
      const kill = setTimeout(() => child.kill('SIGKILL'), 2000)
      child.once('close', () => { clearTimeout(kill); done() }); child.kill('SIGTERM')
    })
    throw error
  } finally {
    pending = undefined
    if (runtime === child) {
      child.unref()
      for (const stream of [child.stdin, child.stdout, child.stderr]) (stream as unknown as { unref(): void }).unref()
      idle = setTimeout(() => { if (runtime === child) { runtime = undefined; child.kill() } }, 60_000)
      idle.unref()
    }
  }
}
