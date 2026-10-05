import type { PersistedState } from './types'

const KEY = 'one-dsa:dsa-mastery:v1'

export const fallbackState: PersistedState = {
  version: 1,
  view: 'editor',
  draft: '',
  mastery: {},
  requestCollapsed: false,
  chat: [],
  aiModel: 'none',
}

export function loadState(): PersistedState {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? 'null') as
      | Partial<PersistedState>
      | null
    if (!parsed || parsed.version !== 1) return fallbackState
    return {
      ...fallbackState,
      ...parsed,
      view:
        parsed.view === 'reference' ||
        parsed.view === 'editor' ||
        parsed.view === 'tutor'
          ? parsed.view
          : 'editor',
      mastery:
        parsed.mastery && typeof parsed.mastery === 'object' ? parsed.mastery : {},
      chat: Array.isArray(parsed.chat) ? parsed.chat : [],
    }
  } catch {
    return fallbackState
  }
}

export function saveState(state: PersistedState) {
  localStorage.setItem(KEY, JSON.stringify(state))
}

export function resetState() {
  localStorage.removeItem(KEY)
}
