import type { MLCEngineInterface } from '@mlc-ai/web-llm'
import type { AiModel } from './types'

const MODEL_IDS = {
  smollm: 'SmolLM2-360M-Instruct-q4f16_1-MLC',
  llama: 'Llama-3.2-1B-Instruct-q4f16_1-MLC',
} as const

let engine: MLCEngineInterface | undefined
let engineWorker: Worker | undefined
let loadGeneration = 0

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
  await unloadLocalAi()
  const generation = ++loadGeneration
  const { CreateWebWorkerMLCEngine } = await import('@mlc-ai/web-llm')
  const nextWorker = new Worker(new URL('./ai.worker.ts', import.meta.url), {
    type: 'module',
  })
  engineWorker = nextWorker
  let nextEngine: MLCEngineInterface
  try {
    nextEngine = await CreateWebWorkerMLCEngine(
      nextWorker,
      MODEL_IDS[model],
      {
        initProgressCallback: (progress) => onProgress(progress.text),
      },
    )
  } catch (error) {
    if (engineWorker === nextWorker) engineWorker = undefined
    nextWorker.terminate()
    throw error
  }
  if (generation !== loadGeneration) {
    await nextEngine.unload().catch(() => undefined)
    nextWorker.terminate()
    throw new Error('Local AI loading was stopped because the page moved to the background.')
  }
  engine = nextEngine
}

export async function improveHint(
  deterministicHint: string,
  task: string,
) {
  if (!engine) return deterministicHint
  const response = await engine.chat.completions.create({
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
  })
  const localWording = response.choices[0]?.message.content?.trim()
  return localWording
    ? `${deterministicHint}\n\nOptional local-AI wording: ${localWording}`
    : deterministicHint
}

export async function unloadLocalAi() {
  loadGeneration += 1
  const activeEngine = engine
  engine = undefined
  try {
    await activeEngine?.unload()
  } finally {
    engineWorker?.terminate()
    engineWorker = undefined
  }
}
