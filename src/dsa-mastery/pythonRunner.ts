import type { PythonResult } from './types'

let worker: Worker | undefined
let ready: Promise<void> | undefined

type WorkerMessage =
  | { type: 'ready' }
  | { type: 'init-error'; error: string }
  | ({ type: 'result'; id: string } & PythonResult)

function createWorker() {
  worker?.terminate()
  worker = new Worker(new URL('./python.worker.ts', import.meta.url))
  ready = undefined
  return worker
}

function initializeWorker(activeWorker: Worker) {
  if (ready) return ready
  ready = new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      activeWorker.terminate()
      if (worker === activeWorker) {
        worker = undefined
        ready = undefined
      }
      reject(new Error('Python took too long to download. Check your connection and retry.'))
    }, 120_000)
    const listener = (event: MessageEvent<WorkerMessage>) => {
      if (event.data.type !== 'ready' && event.data.type !== 'init-error') return
      window.clearTimeout(timer)
      activeWorker.removeEventListener('message', listener)
      if (event.data.type === 'ready') {
        resolve()
      } else {
        ready = undefined
        reject(new Error(event.data.error))
      }
    }
    activeWorker.addEventListener('message', listener)
    activeWorker.postMessage({ type: 'init' })
  })
  return ready
}

export async function runPython(
  code: string,
  timeoutMs = 5_000,
): Promise<PythonResult> {
  const activeWorker = worker ?? createWorker()
  try {
    await initializeWorker(activeWorker)
  } catch (error) {
    return {
      stdout: '',
      stderr: error instanceof Error ? error.message : 'Python failed to initialize.',
      durationMs: 0,
      timedOut: false,
    }
  }
  const id = crypto.randomUUID()
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      createWorker()
      resolve({
        stdout: '',
        stderr: `Execution exceeded the ${timeoutMs / 1_000}-second mobile safety limit.`,
        durationMs: timeoutMs,
        timedOut: true,
      })
    }, timeoutMs)
    const listener = (event: MessageEvent<WorkerMessage>) => {
      if (event.data.type !== 'result' || event.data.id !== id) return
      window.clearTimeout(timer)
      activeWorker.removeEventListener('message', listener)
      resolve(event.data)
    }
    activeWorker.addEventListener('message', listener)
    activeWorker.postMessage({ type: 'run', id, code })
  })
}

export function stopPython() {
  worker?.terminate()
  worker = undefined
  ready = undefined
}
