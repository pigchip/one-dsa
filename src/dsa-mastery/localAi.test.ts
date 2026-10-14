import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { deleteLocalAiCache, loadLocalAi, unloadLocalAi } from './localAi'

const mocks = vi.hoisted(() => ({
  create: vi.fn(() => new Promise<never>(() => {})),
  deleteCache: vi.fn(async () => {}),
  deleteArtifact: vi.fn<(request: Request) => Promise<boolean>>(async () => true),
}))
vi.mock('@mlc-ai/web-llm', () => ({
  CreateWebWorkerMLCEngine: mocks.create,
  deleteModelAllInfoInCache: mocks.deleteCache,
  prebuiltAppConfig: {
    model_list: [
      { model_id: 'SmolLM2-360M-Instruct-q4f16_1-MLC', model: 'https://huggingface.co/mlc-ai/small' },
      { model_id: 'Llama-3.2-1B-Instruct-q4f16_1-MLC', model: 'https://huggingface.co/mlc-ai/large' },
    ],
  },
}))

class FakeWorker {
  static instances: FakeWorker[] = []
  terminated = false
  constructor() { FakeWorker.instances.push(this) }
  terminate() { this.terminated = true }
}

beforeEach(() => {
  FakeWorker.instances = []
  mocks.create.mockClear()
  mocks.deleteCache.mockClear()
  mocks.deleteArtifact.mockClear()
  vi.stubGlobal('navigator', { gpu: {} })
  vi.stubGlobal('Worker', FakeWorker)
  vi.stubGlobal('caches', {
    open: async () => ({
      keys: async () => [
        new Request('https://huggingface.co/mlc-ai/small/resolve/main/tensor-cache.json'),
        new Request('https://huggingface.co/mlc-ai/large/resolve/main/tensor-cache.json'),
        new Request('https://huggingface.co/mlc-ai/other/resolve/main/tensor-cache.json'),
      ],
      delete: mocks.deleteArtifact,
    }),
  })
})

afterEach(async () => {
  await unloadLocalAi()
  vi.unstubAllGlobals()
})

test('cancelling a pending model download rejects immediately and terminates its worker', async () => {
  const load = loadLocalAi('smollm', () => {})
  const rejected = expect(load).rejects.toThrow('cancelled')
  await vi.waitFor(() => expect(mocks.create).toHaveBeenCalledOnce())
  await unloadLocalAi()
  await rejected
  expect(FakeWorker.instances[0]?.terminated).toBe(true)
})

test('cancelling before the runtime import completes does not create a worker', async () => {
  const load = loadLocalAi('smollm', () => {})
  const rejected = expect(load).rejects.toThrow('cancelled')
  await unloadLocalAi()
  await rejected
  expect(FakeWorker.instances).toHaveLength(0)
})

test('explicit cache deletion clears both supported models', async () => {
  await deleteLocalAiCache()
  expect(mocks.deleteCache.mock.calls).toEqual([
    ['SmolLM2-360M-Instruct-q4f16_1-MLC'],
    ['Llama-3.2-1B-Instruct-q4f16_1-MLC'],
  ])
  expect(mocks.deleteArtifact.mock.calls.map(([request]) => request.url)).toEqual([
    'https://huggingface.co/mlc-ai/small/resolve/main/tensor-cache.json',
    'https://huggingface.co/mlc-ai/large/resolve/main/tensor-cache.json',
  ])
})
