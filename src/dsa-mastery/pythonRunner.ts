import type { PythonResult, PythonRuntimeStatus } from './types'

let worker: Worker | undefined
let initialization:
  | {
      promise: Promise<void>
      cancel: () => void
    }
  | undefined
let initialized = false
let generation = 0
const pendingRuns = new Set<() => void>()

type WorkerMessage =
  | { type: 'ready' }
  | { type: 'init-error'; error: string }
  | ({ type: 'result'; id: string } & PythonResult)

class PythonCancelledError extends Error {}

function cancelledResult(): PythonResult {
  return {
    stdout: '',
    stderr: '',
    durationMs: 0,
    timedOut: false,
    failureKind: 'cancelled',
  }
}

function replaceWorker() {
  worker?.terminate()
  worker = new Worker(new URL('./python.worker.ts', import.meta.url))
  initialization = undefined
  initialized = false
  return worker
}

function initializeWorker(activeWorker: Worker) {
  if (initialization) return initialization.promise

  let cancel: () => void = () => undefined
  const promise = new Promise<void>((resolve, reject) => {
    let settled = false
    const settle = (action: () => void) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      activeWorker.removeEventListener('message', listener)
      activeWorker.removeEventListener('error', onWorkerError)
      action()
    }
    const fail = (error: Error) => {
      settle(() => {
        if (worker === activeWorker) {
          activeWorker.terminate()
          worker = undefined
          initialization = undefined
          initialized = false
        }
        reject(error)
      })
    }
    const timer = window.setTimeout(
      () => fail(new Error('Python took too long to download. Check your connection and retry.')),
      120_000,
    )
    const onWorkerError = () =>
      fail(
        new Error(
          'Browser-local Python could not start. Check browser permissions and your connection.',
        ),
      )
    const listener = (event: MessageEvent<WorkerMessage>) => {
      if (event.data.type !== 'ready' && event.data.type !== 'init-error') return
      if (event.data.type === 'ready') {
        settle(() => {
          initialized = true
          resolve()
        })
      } else {
        fail(new Error(event.data.error))
      }
    }
    cancel = () => fail(new PythonCancelledError('Python initialization was cancelled.'))
    activeWorker.addEventListener('message', listener)
    activeWorker.addEventListener('error', onWorkerError)
    activeWorker.postMessage({ type: 'init' })
  })
  initialization = { promise, cancel }
  return promise
}

export function runPython(
  code: string,
  timeoutMs = 5_000,
  onStatus?: (status: PythonRuntimeStatus) => void,
): Promise<PythonResult> {
  const runGeneration = generation
  const activeWorker = worker ?? replaceWorker()

  return new Promise((resolve) => {
    let settled = false
    let executionCleanup: () => void = () => undefined
    const emit = (status: PythonRuntimeStatus) => {
      if (!settled && generation === runGeneration) onStatus?.(status)
    }
    const settle = (result: PythonResult) => {
      if (settled) return
      settled = true
      executionCleanup()
      pendingRuns.delete(cancel)
      resolve(result)
    }
    const cancel = () => settle(cancelledResult())
    pendingRuns.add(cancel)
    emit(initialized ? 'ready' : 'initializing')

    void (async () => {
      try {
        await initializeWorker(activeWorker)
      } catch (error) {
        if (settled || generation !== runGeneration || error instanceof PythonCancelledError) {
          settle(cancelledResult())
          return
        }
        emit('error')
        settle({
          stdout: '',
          stderr: error instanceof Error ? error.message : 'Python failed to initialize.',
          durationMs: 0,
          timedOut: false,
          failureKind: 'initialization',
        })
        return
      }

      if (settled || generation !== runGeneration) {
        settle(cancelledResult())
        return
      }

      const id = crypto.randomUUID()
      emit('running')
      const timer = window.setTimeout(() => {
        if (settled || generation !== runGeneration) return
        executionCleanup()
        replaceWorker()
        emit('timed-out')
        settle({
          stdout: '',
          stderr: `Execution exceeded the ${timeoutMs / 1_000}-second learner-code safety limit.`,
          durationMs: timeoutMs,
          timedOut: true,
          failureKind: 'execution-timeout',
        })
      }, timeoutMs)
      const onWorkerError = () => {
        if (settled || generation !== runGeneration) return
        executionCleanup()
        replaceWorker()
        emit('error')
        settle({
          stdout: '',
          stderr: 'Browser-local Python stopped unexpectedly. Retry to start a fresh runtime.',
          durationMs: 0,
          timedOut: false,
          failureKind: 'initialization',
        })
      }
      const listener = (event: MessageEvent<WorkerMessage>) => {
        if (event.data.type !== 'result' || event.data.id !== id) return
        executionCleanup()
        emit('ready')
        settle(event.data)
      }
      executionCleanup = () => {
        window.clearTimeout(timer)
        activeWorker.removeEventListener('message', listener)
        activeWorker.removeEventListener('error', onWorkerError)
      }
      activeWorker.addEventListener('message', listener)
      activeWorker.addEventListener('error', onWorkerError)
      activeWorker.postMessage({ type: 'run', id, code })
    })()
  })
}

export function stopPython() {
  generation += 1
  initialization?.cancel()
  initialization = undefined
  worker?.terminate()
  worker = undefined
  initialized = false
  for (const cancel of [...pendingRuns]) cancel()
  pendingRuns.clear()
}
