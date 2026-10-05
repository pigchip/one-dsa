import type { PracticeTarget } from './types'

const STOP_WORDS = new Set([
  'def',
  'return',
  'for',
  'in',
  'if',
  'else',
  'while',
  'range',
  'len',
  'true',
  'false',
  'none',
  'and',
  'or',
  'not',
])

function tokens(source: string) {
  return new Set(
    (source.toLowerCase().match(/[a-z_][a-z0-9_]*|==|!=|<=|>=|\+=|-=|\*=|\/\//g) ?? [])
      .filter((token) => !STOP_WORDS.has(token)),
  )
}

export function evaluatePattern(target: PracticeTarget, source: string) {
  const expected = tokens(target.card.syntax)
  const actual = tokens(source)
  const matched = [...expected].filter((token) => actual.has(token))
  const score = expected.size === 0 ? 1 : matched.length / expected.size
  const threshold = target.phase === 'recall' ? 0.62 : 0.42
  const missing = [...expected].filter((token) => !actual.has(token)).slice(0, 4)
  return {
    correct: source.trim().length > 0 && score >= threshold,
    score,
    feedback:
      missing.length === 0
        ? 'The submitted code includes the expected implementation pattern.'
        : `Revisit the key operations around ${missing.map((token) => `\`${token}\``).join(', ')}.`,
  }
}

export function buildRequest(target: PracticeTarget | undefined) {
  if (!target) {
    return {
      title: 'Roadmap complete',
      difficulty: 'Complete',
      topic: 'DSA Mastery',
      body: 'You completed every currently deployed recall pattern and roadmap problem.',
    }
  }
  const recallNumber =
    target.phase === 'recall' ? 'Complete this recall three times from memory.' : ''
  return {
    title:
      target.phase === 'recall'
        ? target.card.label
        : target.card.subsectionTitle ?? target.card.label,
    difficulty: target.card.difficulty ?? (target.phase === 'recall' ? 'Recall' : 'Practice'),
    topic: target.card.topicTitle ?? 'DSA',
    body:
      target.phase === 'recall'
        ? `${target.card.explanation ?? 'Recreate this Python implementation pattern.'} ${recallNumber}`
        : `${target.card.explanation ?? `Solve ${target.card.label}.`} Write working Python that includes the essential pattern shown by this roadmap card.`,
  }
}

export function smallestHint(target: PracticeTarget) {
  const firstLine = target.card.syntax.split(/\r?\n/).find((line) => line.trim())
  return firstLine
    ? `Start with the structure implied by \`${firstLine.trim()}\`, then complete it from memory.`
    : 'Write the smallest Python function shape that matches the requested pattern.'
}
