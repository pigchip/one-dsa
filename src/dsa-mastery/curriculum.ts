import rawCatalog from './data/patterns.json'
import type { PatternCard, PatternMastery, PracticeTarget } from './types'

interface CatalogFile {
  version: number
  patterns: PatternCard[]
}

const numeric = (value: number | undefined) =>
  Number.isFinite(value) ? value! : Number.MAX_SAFE_INTEGER

export const cards = [...(rawCatalog as CatalogFile).patterns].sort(
  (left, right) =>
    numeric(left.topicOrder) - numeric(right.topicOrder) ||
    numeric(left.subsectionOrder) - numeric(right.subsectionOrder) ||
    numeric(left.cardOrder) - numeric(right.cardOrder),
)

export const topics = Object.values(
  cards.reduce<
    Record<
      string,
      {
        id: string
        title: string
        order: number
        cards: PatternCard[]
      }
    >
  >((result, card) => {
    const id = card.topicId ?? 'general'
    const topic = result[id] ?? {
      id,
      title: card.topicTitle ?? 'General',
      order: numeric(card.topicOrder),
      cards: [],
    }
    topic.cards.push(card)
    result[id] = topic
    return result
  }, {}),
).sort((left, right) => left.order - right.order)

export function relatedProblemIds(card: PatternCard): string[] {
  if (card.cardKind === 'problem') return [card.id]
  const topicProblems = cards.filter(
    (candidate) =>
      candidate.topicId === card.topicId && candidate.cardKind === 'problem',
  )
  const explicit = topicProblems.filter((problem) =>
    problem.techniqueIds?.includes(card.id),
  )
  return (explicit.length ? explicit : topicProblems).map((problem) => problem.id)
}

export function isProblemSolved(
  mastery: Record<string, PatternMastery>,
  problemId: string,
) {
  return Object.values(mastery).some((state) =>
    state.solvedProblemIds.includes(problemId),
  )
}

export function getPracticeTarget(
  mastery: Record<string, PatternMastery>,
): PracticeTarget | undefined {
  for (const topic of topics) {
    for (const card of topic.cards) {
      if (
        card.cardKind !== 'problem' &&
        (mastery[card.id]?.recallCorrectCount ?? 0) < 3
      ) {
        return {
          phase: 'recall',
          card,
          topicId: topic.id,
          subsectionId: card.subsectionId ?? card.category ?? 'general',
        }
      }
    }
    for (const card of topic.cards) {
      if (card.cardKind === 'problem' && !isProblemSolved(mastery, card.id)) {
        return {
          phase: 'problem',
          card,
          topicId: topic.id,
          subsectionId: card.subsectionId ?? card.category ?? 'general',
        }
      }
    }
  }
  return undefined
}

export function cardProgress(
  card: PatternCard,
  mastery: Record<string, PatternMastery>,
) {
  if (card.cardKind === 'problem') {
    return isProblemSolved(mastery, card.id) ? 100 : 0
  }
  const state = mastery[card.id] ?? {
    recallCorrectCount: 0,
    solvedProblemIds: [],
  }
  const recall = Math.min(3, state.recallCorrectCount) * 25
  const related = relatedProblemIds(card)
  const solved = related.filter((id) => state.solvedProblemIds.includes(id)).length
  return Math.min(100, recall + (related.length ? Math.round((solved / related.length) * 25) : 0))
}

export function updateMastery(
  mastery: Record<string, PatternMastery>,
  target: PracticeTarget,
) {
  const next = structuredClone(mastery)
  if (target.phase === 'recall') {
    const state = next[target.card.id] ?? {
      recallCorrectCount: 0,
      solvedProblemIds: [],
    }
    next[target.card.id] = {
      ...state,
      recallCorrectCount: Math.min(3, state.recallCorrectCount + 1),
    }
    return next
  }
  for (const card of cards) {
    if (
      card.cardKind !== 'problem' &&
      relatedProblemIds(card).includes(target.card.id)
    ) {
      const state = next[card.id] ?? {
        recallCorrectCount: 0,
        solvedProblemIds: [],
      }
      next[card.id] = {
        ...state,
        solvedProblemIds: [...new Set([...state.solvedProblemIds, target.card.id])],
      }
    }
  }
  next[target.card.id] = {
    recallCorrectCount: 3,
    solvedProblemIds: [target.card.id],
  }
  return next
}
