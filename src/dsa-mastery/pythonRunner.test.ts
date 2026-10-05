import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { runPython, stopPython } from './pythonRunner'

class FakeWorker extends EventTarget {
  static instances: FakeWorker[] = []
  messages: unknown[] = []
  terminated = false

  constructor() {
    super()
    FakeWorker.instances.push(this)
  }

  postMessage(message: unknown) {
    this.messages.push(message)
  }

  terminate() {
    this.terminated = true
  }

  emitMessage(data: unknown) {
    const event = new Event('message')
    Object.defineProperty(event, 'data', { value: data })
    this.dispatchEvent(event)
  }
}

describe('browser Python cancellation', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    FakeWorker.instances = []
    vi.stubGlobal('window', globalThis)
    vi.stubGlobal('Worker', FakeWorker)
  })

  afterEach(() => {
    stopPython()
    vi.clearAllTimers()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  test('stopPython settles pending initialization as cancelled and clears its timer', async () => {
    const resultPromise = runPython('print("hello")')
    const activeWorker = FakeWorker.instances[0]

    expect(activeWorker?.messages).toEqual([{ type: 'init' }])
    expect(vi.getTimerCount()).toBe(1)

    stopPython()

    await expect(resultPromise).resolves.toMatchObject({
      failureKind: 'cancelled',
      timedOut: false,
    })
    expect(activeWorker?.terminated).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  test('stopPython settles active execution and removes its timeout', async () => {
    const resultPromise = runPython('while True: pass')
    const activeWorker = FakeWorker.instances[0]
    activeWorker?.emitMessage({ type: 'ready' })
    await Promise.resolve()

    expect(
      activeWorker?.messages.some(
        (entry) => (entry as { type?: string }).type === 'run',
      ),
    ).toBe(true)
    expect(vi.getTimerCount()).toBe(1)

    stopPython()

    await expect(resultPromise).resolves.toMatchObject({
      failureKind: 'cancelled',
      timedOut: false,
    })
    expect(vi.getTimerCount()).toBe(0)
  })
})
