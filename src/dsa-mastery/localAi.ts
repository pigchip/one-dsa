import type { MLCEngineInterface } from '@mlc-ai/web-llm'
import type { AiModel } from './types'

const MODEL_IDS = {
  smollm: 'SmolLM2-360M-Instruct-q4f16_1-MLC',
  llama: 'Llama-3.2-1B-Instruct-q4f16_1-MLC',
} as const

let engine: MLCEngineInterface | undefined

export function hasWebGpu() {
  return 'gpu' in navigator
}

export async function loadLocalAi(
  model: Exclude<AiModel, 'none'>,
  onProgress: (text: string) => void,
) {
  if (!hasWebGpu()) {
    throw new Error('This browser does not expose WebGPU. Deterministic tutoring remains available.')
  }
  const { CreateWebWorkerMLCEngine } = await import('@mlc-ai/web-llm')
  engine = await CreateWebWorkerMLCEngine(
    new Worker(new URL('./ai.worker.ts', import.meta.url), { type: 'module' }),
    MODEL_IDS[model],
    {
      initProgressCallback: (progress) => onProgress(progress.text),
    },
  )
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
          'You are a concise Python DSA tutor. Rephrase the supplied deterministic hint in at most 45 words. Do not reveal a full solution and ask exactly one focused retry question.',
      },
      {
        role: 'user',
        content: `Task: ${task}\nHint: ${deterministicHint}`,
      },
    ],
    temperature: 0.2,
    max_tokens: 80,
  })
  return response.choices[0]?.message.content?.trim() || deterministicHint
}

export async function unloadLocalAi() {
  await engine?.unload()
  engine = undefined
}
