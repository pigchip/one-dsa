import { python } from '@codemirror/lang-python'
import CodeMirror from '@uiw/react-codemirror'
import { useEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  cardProgress,
  cards,
  getPracticeTarget,
  relatedProblemIds,
  topics,
  updateMastery,
} from './curriculum'
import { buildRequest, evaluatePattern, smallestHint } from './evaluator'
import {
  hasWebGpu,
  improveHint,
  loadLocalAi,
  unloadLocalAi,
} from './localAi'
import { runPython, stopPython } from './pythonRunner'
import { fallbackState, loadState, resetState, saveState } from './storage'
import type {
  AiModel,
  ChatMessage,
  PatternCard,
  PersistedState,
  PythonResult,
  ViewName,
} from './types'
import './app.css'

const VIEW_LABELS: Record<ViewName, string> = {
  reference: 'Syntax Reference',
  editor: 'Code Editor',
  tutor: 'DSA Active Recall Tutor',
}

function message(
  role: ChatMessage['role'],
  content: string,
  code?: string,
): ChatMessage {
  return { id: crypto.randomUUID(), role, content, code }
}

function Milestones({
  card,
  state,
}: {
  card: PatternCard
  state: PersistedState
}) {
  if (card.cardKind === 'problem') return null
  const mastery = state.mastery[card.id] ?? {
    recallCorrectCount: 0,
    solvedProblemIds: [],
  }
  const related = relatedProblemIds(card)
  const solved = related.filter((id) =>
    mastery.solvedProblemIds.includes(id),
  ).length
  const problemFill = related.length ? solved / related.length : 0
  return (
    <span
      className="milestones"
      aria-label={`${mastery.recallCorrectCount} of 3 recall milestones and ${solved} of ${related.length} related problems complete`}
    >
      {[0, 1, 2].map((index) => (
        <i className={index < mastery.recallCorrectCount ? 'done' : ''} key={index} />
      ))}
      <i
        className={problemFill === 1 ? 'done' : ''}
        style={{ '--dot-fill': `${Math.round(problemFill * 100)}%` } as React.CSSProperties}
      />
    </span>
  )
}

export default function App() {
  const [state, setState] = useState(loadState)
  const [menuOpen, setMenuOpen] = useState(false)
  const [expandedCard, setExpandedCard] = useState<string>()
  const [note, setNote] = useState('')
  const [running, setRunning] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [runResult, setRunResult] = useState<PythonResult>()
  const [error, setError] = useState('')
  const [aiStatus, setAiStatus] = useState('')
  const headingRef = useRef<HTMLHeadingElement>(null)

  const target = useMemo(() => getPracticeTarget(state.mastery), [state.mastery])
  const request = useMemo(() => buildRequest(target), [target])
  const overallProgress = useMemo(
    () =>
      Math.round(
        cards.reduce(
          (sum, card) => sum + cardProgress(card, state.mastery),
          0,
        ) / cards.length,
      ),
    [state.mastery],
  )

  useEffect(() => saveState(state), [state])

  useEffect(() => {
    headingRef.current?.focus()
  }, [state.view])

  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [])

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) void unloadLocalAi()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  function update(next: Partial<PersistedState>) {
    setState((current) => ({ ...current, ...next }))
  }

  function switchView(view: ViewName) {
    update({ view })
    setMenuOpen(false)
  }

  async function execute() {
    if (!state.draft.trim() || running) return
    setRunning(true)
    setError('')
    try {
      setRunResult(await runPython(state.draft))
    } catch (runError) {
      setError(runError instanceof Error ? runError.message : 'Python failed to start.')
    } finally {
      setRunning(false)
    }
  }

  async function tutorReply(deterministic: string) {
    if (state.aiModel === 'none' || !target) return deterministic
    try {
      return await improveHint(deterministic, request.body)
    } catch {
      return deterministic
    }
  }

  async function submitAttempt() {
    if (!target || !state.draft.trim() || submitting) return
    setSubmitting(true)
    setError('')
    const userMessage = message('user', 'Submitted Python attempt', state.draft)
    update({
      requestCollapsed: true,
      chat: [...state.chat, userMessage],
    })
    try {
      const result = await runPython(state.draft)
      setRunResult(result)
      if (result.stderr || result.timedOut) {
        const feedback = await tutorReply(
          'Fix the Python execution error first, then retry the same task.',
        )
        setState((current) => ({
          ...current,
          chat: [...current.chat, message('tutor', feedback)],
        }))
        return
      }
      const evaluation = evaluatePattern(target, state.draft)
      if (!evaluation.correct) {
        const feedback = await tutorReply(evaluation.feedback)
        setState((current) => ({
          ...current,
          chat: [
            ...current.chat,
            message(
              'tutor',
              `${feedback} What is the smallest change that adds the missing operation?`,
            ),
          ],
        }))
        return
      }
      setState((current) => ({
        ...current,
        draft: '',
        mastery: updateMastery(current.mastery, target),
        requestCollapsed: false,
        chat: [],
      }))
      setRunResult(undefined)
    } finally {
      setSubmitting(false)
    }
  }

  async function sendNote(kind: 'note' | 'idk') {
    if (!target) return
    const userText =
      kind === 'idk' ? "I don't know yet." : note.trim()
    if (!userText) return
    update({
      requestCollapsed: true,
      chat: [...state.chat, message('user', userText)],
    })
    setNote('')
    const hint = await tutorReply(smallestHint(target))
    setState((current) => ({
      ...current,
      chat: [
        ...current.chat,
        message('tutor', `${hint} What line would you write first?`),
      ],
    }))
  }

  async function enableAi(model: Exclude<AiModel, 'none'>) {
    setAiStatus('Preparing local model…')
    setError('')
    try {
      await loadLocalAi(model, setAiStatus)
      update({ aiModel: model })
      setAiStatus('Local AI ready. Correctness still uses deterministic checks.')
    } catch (loadError) {
      update({ aiModel: 'none' })
      setAiStatus('')
      setError(
        loadError instanceof Error
          ? loadError.message
          : 'Local AI could not be loaded.',
      )
    }
  }

  async function disableAi() {
    await unloadLocalAi()
    update({ aiModel: 'none' })
    setAiStatus('')
  }

  function clearProgress() {
    stopPython()
    resetState()
    setState(fallbackState)
    setRunResult(undefined)
    setMenuOpen(false)
  }

  return (
    <main className="mastery-app">
      <header className="app-header">
        <button
          className="menu-button"
          type="button"
          aria-label="Open navigation"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen(true)}
        >
          <span />
          <span />
          <span />
        </button>
        <div>
          <strong>DSA Mastery</strong>
          <small>{VIEW_LABELS[state.view]}</small>
        </div>
        <span className="overall-progress">{overallProgress}%</span>
      </header>

      {menuOpen && (
        <div className="drawer-layer" role="presentation" onClick={() => setMenuOpen(false)}>
          <nav
            className="drawer"
            aria-label="DSA Mastery views"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="drawer-heading">
              <strong>Choose a view</strong>
              <button type="button" onClick={() => setMenuOpen(false)} aria-label="Close menu">
                ×
              </button>
            </div>
            {(Object.keys(VIEW_LABELS) as ViewName[]).map((view) => (
              <button
                type="button"
                className={state.view === view ? 'active' : ''}
                aria-current={state.view === view ? 'page' : undefined}
                onClick={() => switchView(view)}
                key={view}
              >
                <span>{VIEW_LABELS[view]}</span>
                {state.view === view && <b>Current</b>}
              </button>
            ))}
            <a href={`${import.meta.env.BASE_URL}`}>Back to One-DSA</a>
            <button className="danger" type="button" onClick={clearProgress}>
              Reset local mastery
            </button>
          </nav>
        </div>
      )}

      <section className="active-view" aria-label={VIEW_LABELS[state.view]}>
        <h1 ref={headingRef} tabIndex={-1}>
          {VIEW_LABELS[state.view]}
        </h1>

        {state.view === 'editor' && (
          <div className="editor-view">
            <div className="mobile-card compact-task">
              <span>{request.topic}</span>
              <strong>{request.title}</strong>
              <button type="button" onClick={() => switchView('tutor')}>
                View task
              </button>
            </div>
            <div className="editor-shell">
              <CodeMirror
                value={state.draft}
                height="100%"
                minHeight="420px"
                extensions={[python()]}
                theme="dark"
                onChange={(draft) => update({ draft })}
                basicSetup={{
                  foldGutter: false,
                  autocompletion: false,
                  highlightActiveLine: true,
                  lineNumbers: true,
                }}
              />
            </div>
            <div className="sticky-actions">
              <button
                className="secondary"
                type="button"
                disabled={!state.draft.trim() || running}
                onClick={() => void execute()}
              >
                {running ? 'Loading Python…' : 'Run'}
              </button>
              <button
                className="primary"
                type="button"
                disabled={!target || !state.draft.trim() || submitting}
                onClick={() => void submitAttempt()}
              >
                {submitting ? 'Checking…' : 'Submit'}
              </button>
            </div>
            {runResult && (
              <section className="run-output" aria-live="polite">
                <div>
                  <strong>{runResult.stderr ? 'Error' : 'Output'}</strong>
                  <small>{runResult.durationMs} ms</small>
                </div>
                <pre>{runResult.stdout || runResult.stderr || '(no output)'}</pre>
              </section>
            )}
          </div>
        )}

        {state.view === 'tutor' && (
          <div className="tutor-view">
            <section className={`request-card ${state.requestCollapsed ? 'collapsed' : ''}`}>
              {state.requestCollapsed ? (
                <button type="button" onClick={() => update({ requestCollapsed: false })}>
                  <span>{request.title}</span>
                  <b>⌄</b>
                </button>
              ) : (
                <>
                  <div className="request-heading">
                    <span>Current request</span>
                    <button type="button" onClick={() => update({ requestCollapsed: true })}>
                      Collapse
                    </button>
                  </div>
                  <h2>{request.title}</h2>
                  <div className="request-tags">
                    <span>{request.difficulty}</span>
                    <span>{request.topic}</span>
                    {target && <span>{target.phase}</span>}
                  </div>
                  <p>{request.body}</p>
                </>
              )}
            </section>

            {state.chat.length > 0 && (
              <section className="chat" aria-label="Current problem conversation">
                {state.chat.map((entry) => (
                  <article className={entry.role} key={entry.id}>
                    <strong>{entry.role === 'user' ? 'You' : 'Tutor'}</strong>
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>
                      {entry.content}
                    </ReactMarkdown>
                    {entry.code && <pre>{entry.code}</pre>}
                  </article>
                ))}
              </section>
            )}

            <section className="ai-card">
              <strong>Optional on-device AI</strong>
              <p>
                Deterministic mode grades every exercise. Local AI only rewrites hints.
                Model downloads can use battery, storage, data, and device memory.
              </p>
              {!hasWebGpu() && <small>WebGPU is unavailable; deterministic mode is active.</small>}
              {hasWebGpu() && state.aiModel === 'none' && (
                <div className="ai-options">
                  <button type="button" onClick={() => void enableAi('smollm')}>
                    SmolLM2 360M · phone option
                  </button>
                  <button type="button" onClick={() => void enableAi('llama')}>
                    Llama 3.2 1B · high-memory device
                  </button>
                </div>
              )}
              {state.aiModel !== 'none' && (
                <button type="button" onClick={() => void disableAi()}>
                  Unload local AI
                </button>
              )}
              {aiStatus && <small aria-live="polite">{aiStatus}</small>}
            </section>

            <div className="note-composer">
              <textarea
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="Add a note or explain your reasoning…"
                rows={3}
              />
              <div>
                <button type="button" onClick={() => void sendNote('idk')}>
                  I don&apos;t know
                </button>
                <button
                  type="button"
                  disabled={!note.trim()}
                  onClick={() => void sendNote('note')}
                >
                  Send note
                </button>
              </div>
            </div>
          </div>
        )}

        {state.view === 'reference' && (
          <div className="reference-view">
            {topics.map((topic) => {
              const topicProgress = Math.round(
                topic.cards.reduce(
                  (sum, card) => sum + cardProgress(card, state.mastery),
                  0,
                ) / topic.cards.length,
              )
              return (
                <details key={topic.id} open={target?.topicId === topic.id}>
                  <summary>
                    <span>{topic.title}</span>
                    <b>{topicProgress}%</b>
                  </summary>
                  <div className="reference-cards">
                    {topic.cards.map((card) => (
                      <article
                        className={target?.card.id === card.id ? 'current' : ''}
                        key={card.id}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedCard((current) =>
                              current === card.id ? undefined : card.id,
                            )
                          }
                        >
                          <span>
                            <strong>{card.label}</strong>
                            <small>{card.subsectionTitle ?? card.cardKind}</small>
                          </span>
                          <span>
                            <Milestones card={card} state={state} />
                            <b>{cardProgress(card, state.mastery)}%</b>
                          </span>
                        </button>
                        {expandedCard === card.id && (
                          <div className="card-details">
                            <p>{card.explanation}</p>
                            <pre>{card.syntax}</pre>
                          </div>
                        )}
                      </article>
                    ))}
                  </div>
                </details>
              )
            })}
          </div>
        )}
      </section>

      {error && (
        <div className="error-toast" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} aria-label="Dismiss error">
            ×
          </button>
        </div>
      )}
    </main>
  )
}
