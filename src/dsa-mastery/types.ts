export type ViewName = 'reference' | 'editor' | 'tutor'
export type CardKind = 'core' | 'technique' | 'problem'
export type PracticePhase = 'recall' | 'problem'
export type AiModel = 'none' | 'smollm' | 'llama'
export type PythonRuntimeStatus =
  | 'idle'
  | 'initializing'
  | 'ready'
  | 'running'
  | 'timed-out'
  | 'error'
export type LocalAiRuntimeStatus =
  | 'unsupported'
  | 'off'
  | 'loading'
  | 'ready'
  | 'paused'
  | 'error'

export interface PatternCard {
  id: string
  label: string
  syntax: string
  createdAt: string
  category?: string
  topicId?: string
  topicTitle?: string
  topicOrder?: number
  subsectionId?: string
  subsectionTitle?: string
  subsectionOrder?: number
  cardKind?: CardKind
  cardOrder?: number
  explanation?: string
  difficulty?: 'Easy' | 'Medium' | 'Hard'
  techniqueIds?: string[]
}

export interface PatternMastery {
  recallCorrectCount: number
  solvedProblemIds: string[]
}

export interface PracticeTarget {
  phase: PracticePhase
  card: PatternCard
  topicId: string
  subsectionId: string
}

export interface ChatMessage {
  id: string
  role: 'user' | 'tutor'
  content: string
  code?: string
}

export interface PersistedState {
  version: 1
  view: ViewName
  draft: string
  mastery: Record<string, PatternMastery>
  requestCollapsed: boolean
  chat: ChatMessage[]
  aiModel: AiModel
}

export interface PythonResult {
  stdout: string
  stderr: string
  durationMs: number
  timedOut: boolean
  failureKind?: 'initialization' | 'execution-timeout' | 'cancelled'
}
