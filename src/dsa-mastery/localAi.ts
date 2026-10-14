import type { MLCEngineInterface } from '@mlc-ai/web-llm'
import type { AiModel } from './types'

const MODEL_IDS = {
  smollm: 'SmolLM2-360M-Instruct-q4f16_1-MLC',
  llama: 'Llama-3.2-1B-Instruct-q4f16_1-MLC',
} as const

let engine: MLCEngineInterface | undefined
let engineWorker: Worker | undefined
let loadGeneration = 0
const pending = new Set<(error: Error) => void>()

function cancellable<T>(operation: Promise<T>): Promise<T> {
  let cancel: (error: Error) => void
  const stopped = new Promise<never>((_resolve, reject) => {
    cancel = reject
    pending.add(cancel)
  })
  return Promise.race([operation, stopped]).finally(() => pending.delete(cancel))
}

export function hasWebGpu() {
  return typeof navigator !== 'undefined' && 'gpu' in navigator
}

export async function loadLocalAi(
  model: Exclude<AiModel, 'none'>,
  onProgress: (text: string) => void,
) {
  if (!hasWebGpu()) {
    throw new Error('This browser does not expose WebGPU. Deterministic tutoring remains available.')
  }
  unloadLocalAi()
  const generation = ++loadGeneration
  const { CreateWebWorkerMLCEngine } = await import('@mlc-ai/web-llm')
  if (generation !== loadGeneration) throw new Error('Local AI download was cancelled.')
  const nextWorker = new Worker(new URL('./ai.worker.ts', import.meta.url), {
    type: 'module',
  })
  engineWorker = nextWorker
  let nextEngine: MLCEngineInterface
  try {
    nextEngine = await cancellable(CreateWebWorkerMLCEngine(
      nextWorker,
      MODEL_IDS[model],
      {
        initProgressCallback: (progress) => {
          if (generation === loadGeneration) onProgress(progress.text)
        },
      },
    ))
  } catch (error) {
    if (engineWorker === nextWorker) engineWorker = undefined
    nextWorker.terminate()
    throw error
  }
  if (generation !== loadGeneration) {
    nextWorker.terminate()
    throw new Error('Local AI loading was stopped because the page moved to the background.')
  }
  engine = nextEngine
}

export async function improveHint(
  deterministicHint: string,
  task: string,
) {
  if (!engine) throw new Error('The local model is not loaded. Deterministic tutoring remains available.')
  const response = await cancellable(engine.chat.completions.create({
    messages: [
      {
        role: 'system',
        content:
          'You are a concise Python DSA tutor. Rephrase the supplied deterministic hint in at most 45 words. Preserve every technical fact, do not grade correctness, do not reveal a full solution, and ask exactly one focused retry question.',
      },
      {
        role: 'user',
        content: `Task: ${task}\nHint: ${deterministicHint}`,
      },
    ],
    temperature: 0.2,
    max_tokens: 80,
  }))
  const localWording = response.choices[0]?.message.content?.trim()
  return localWording
    ? `${deterministicHint}\n\nOptional local-AI wording: ${localWording}`
    : deterministicHint
}

export function unloadLocalAi() {
  loadGeneration += 1
  engine = undefined
  for (const cancel of pending) cancel(new Error('Local AI operation was cancelled.'))
  pending.clear()
  engineWorker?.terminate()
  engineWorker = undefined
}

export async function deleteLocalAiCache() {
  await unloadLocalAi()
  const { deleteModelAllInfoInCache, prebuiltAppConfig } = await import('@mlc-ai/web-llm')
  const cache = await caches.open('webllm/model')
  for (const model of Object.values(MODEL_IDS)) {
    await deleteModelAllInfoInCache(model)
    const record = prebuiltAppConfig.model_list.find(entry => entry.model_id === model)
    if (!record) throw new Error(`Missing cache configuration for ${model}.`)
    const prefix = new URL(record.model.replace(/\/?$/u, '/')).href
    for (const request of await cache.keys()) {
      if (request.url.startsWith(prefix)) await cache.delete(request)
    }
  }
}
