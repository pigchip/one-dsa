declare function importScripts(...urls: string[]): void

interface PyodideApi {
  runPythonAsync(code: string): Promise<unknown>
  setStdout(options: { batched(message: string): void }): void
  setStderr(options: { batched(message: string): void }): void
}

declare global {
  function loadPyodide(options: { indexURL: string }): Promise<PyodideApi>
}

let runtime: Promise<PyodideApi> | undefined

async function getRuntime() {
  if (!runtime) {
    importScripts('https://cdn.jsdelivr.net/pyodide/v0.27.7/full/pyodide.js')
    runtime = loadPyodide({
      indexURL: 'https://cdn.jsdelivr.net/pyodide/v0.27.7/full/',
    })
  }
  return runtime
}

type WorkerRequest =
  | { type: 'init' }
  | { type: 'run'; id: string; code: string }

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  if (event.data.type === 'init') {
    try {
      await getRuntime()
      self.postMessage({ type: 'ready' })
    } catch (error) {
      runtime = undefined
      self.postMessage({
        type: 'init-error',
        error: error instanceof Error ? error.message : String(error),
      })
    }
    return
  }

  const { id, code } = event.data
  const stdout: string[] = []
  const stderr: string[] = []
  try {
    const pyodide = await getRuntime()
    const started = performance.now()
    pyodide.setStdout({ batched: (message) => stdout.push(message) })
    pyodide.setStderr({ batched: (message) => stderr.push(message) })
    await pyodide.runPythonAsync(code)
    self.postMessage({
      type: 'result',
      id,
      stdout: stdout.join('\n'),
      stderr: stderr.join('\n'),
      durationMs: Math.round(performance.now() - started),
      timedOut: false,
    })
  } catch (error) {
    stderr.push(error instanceof Error ? error.message : String(error))
    self.postMessage({
      type: 'result',
      id,
      stdout: stdout.join('\n'),
      stderr: stderr.join('\n'),
      durationMs: 0,
      timedOut: false,
    })
  }
}

export {}
