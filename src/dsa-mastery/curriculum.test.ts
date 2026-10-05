import { describe, expect, test } from 'vitest'
import {
  cardProgress,
  cards,
  getPracticeTarget,
  topics,
  updateMastery,
} from './curriculum'
import { evaluatePattern } from './evaluator'

describe('mobile DSA mastery curriculum', () => {
  test('every deployed card has deterministic evaluation source', () => {
    expect(cards.length).toBeGreaterThan(100)
    expect(cards.every((card) => card.id && card.label && card.syntax !== undefined)).toBe(true)
  })

  test('starts with the first explicitly ordered recall card', () => {
    const target = getPracticeTarget({})
    expect(target?.phase).toBe('recall')
    expect(target?.topicId).toBe(topics[0]?.id)
    expect(target?.card.id).toBe(cards[0]?.id)
  })

  test('requires three cumulative recalls before moving forward', () => {
    const first = getPracticeTarget({})
    expect(first).toBeDefined()
    let mastery = {}
    mastery = updateMastery(mastery, first!)
    expect(getPracticeTarget(mastery)?.card.id).toBe(first?.card.id)
    mastery = updateMastery(mastery, first!)
    expect(getPracticeTarget(mastery)?.card.id).toBe(first?.card.id)
    mastery = updateMastery(mastery, first!)
    expect(getPracticeTarget(mastery)?.card.id).not.toBe(first?.card.id)
    expect(cardProgress(first!.card, mastery)).toBeGreaterThanOrEqual(75)
  })

  test('canonical syntax satisfies its generated rubric', () => {
    const target = getPracticeTarget({})
    expect(evaluatePattern(target!, target!.card.syntax).correct).toBe(true)
  })
})
