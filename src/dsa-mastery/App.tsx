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
  deleteLocalAiCache,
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
  LocalAiRuntimeStatus,
  PatternCard,
  PersistedState,
  PythonResult,
  PythonRuntimeStatus,
  ViewName,
} from './types'
import './app.css'
import './runtime.css'
import './desktop.css'
import './mobile.css'

const VIEW_LABELS: Record<ViewName, string> = {
  reference: 'Syntax Reference',
  editor: 'Code Editor',
  tutor: 'DSA Active Recall Tutor',
}

const AI_MODEL_LABELS: Record<Exclude<AiModel, 'none'>, string> = {
  smollm: 'SmolLM2 360M',
  llama: 'Llama 3.2 1B',
}

const PYTHON_STATUS_LABELS: Record<PythonRuntimeStatus, string> = {
  idle: 'Browser Python · not loaded',
  initializing: 'Browser Python · loading',
  ready: 'Browser Python · ready',
  running: 'Browser Python · running',
  'timed-out': 'Browser Python · restarted',
  error: 'Browser Python · needs retry',
}

const AI_STATUS_LABELS: Record<LocalAiRuntimeStatus, string> = {
  unsupported: 'Local AI · WebGPU unavailable',
  off: 'Local AI · off',
  loading: 'Local AI · loading',
  ready: 'Local AI · ready',
  paused: 'Local AI · unloaded',
  error: 'Local AI · needs retry',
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
  const [pythonStatus, setPythonStatus] = useState<PythonRuntimeStatus>('idle')
  const [aiRuntimeStatus, setAiRuntimeStatus] =
    useState<LocalAiRuntimeStatus>(() =>
      !hasWebGpu() ? 'unsupported' : state.aiModel === 'none' ? 'off' : 'paused',
    )
  const [panesSwapped, setPanesSwapped] = useState(false)
  const referenceHeadingRef = useRef<HTMLHeadingElement>(null)
  const editorHeadingRef = useRef<HTMLHeadingElement>(null)
  const tutorHeadingRef = useRef<HTMLHeadingElement>(null)
  const operationGenerationRef = useRef(0)
  const aiGenerationRef = useRef(0)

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
    const heading = {
      reference: referenceHeadingRef,
      editor: editorHeadingRef,
      tutor: tutorHeadingRef,
    }[state.view]
    heading.current?.focus()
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
      if (document.hidden) {
        aiGenerationRef.current += 1
        void unloadLocalAi()
        setAiRuntimeStatus((current) =>
          current === 'loading' || current === 'ready' ? 'paused' : current,
        )
        if (state.aiModel !== 'none') {
          setAiStatus('Unloaded while this page is in the background. Reload it when needed.')
        }
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [state.aiModel])

  function update(next: Partial<PersistedState>) {
    setState((current) => ({ ...current, ...next }))
  }

  function switchView(view: ViewName) {
    update({ view })
    setMenuOpen(false)
  }

  function isCurrentOperation(generation: number) {
    return operationGenerationRef.current === generation
  }

  async function execute() {
    if (!state.draft.trim() || running || submitting) return
    const operationGeneration = operationGenerationRef.current
    setRunning(true)
    setError('')
    try {
      const result = await runPython(state.draft, 5_000, (status) => {
        if (isCurrentOperation(operationGeneration)) setPythonStatus(status)
      })
      if (
        !isCurrentOperation(operationGeneration) ||
        result.failureKind === 'cancelled'
      ) return
      setRunResult(result)
      if (result.failureKind === 'initialization') {
        setError(`${result.stderr} Your code and mastery progress remain stored in this browser.`)
      }
    } catch (runError) {
      if (!isCurrentOperation(operationGeneration)) return
      setPythonStatus('error')
      setError(runError instanceof Error ? runError.message : 'Python failed to start.')
    } finally {
      if (isCurrentOperation(operationGeneration)) setRunning(false)
    }
  }

  async function tutorReply(deterministic: string, operationGeneration: number) {
    if (state.aiModel === 'none' || !target) return deterministic
    try {
      const reply = await improveHint(deterministic, request.body)
      return isCurrentOperation(operationGeneration) ? reply : undefined
    } catch (hintError) {
      if (isCurrentOperation(operationGeneration)) setAiStatus(
        `${hintError instanceof Error ? hintError.message : 'Local AI wording failed.'} Showing the deterministic hint.`,
      )
      return isCurrentOperation(operationGeneration) ? deterministic : undefined
    }
  }

  async function submitAttempt() {
    if (!target || !state.draft.trim() || submitting || running) return
    const operationGeneration = operationGenerationRef.current
    const submittedDraft = state.draft
    const submittedTarget = target
    setSubmitting(true)
    setError('')
    const userMessage = message('user', 'Submitted Python attempt', submittedDraft)
    update({
      requestCollapsed: true,
      chat: [...state.chat, userMessage],
    })
    try {
      const result = await runPython(submittedDraft, 5_000, (status) => {
        if (isCurrentOperation(operationGeneration)) setPythonStatus(status)
      })
      if (
        !isCurrentOperation(operationGeneration) ||
        result.failureKind === 'cancelled'
      ) return
      setRunResult(result)
      if (result.stderr || result.timedOut) {
        const deterministicFeedback =
          result.failureKind === 'initialization'
            ? 'Browser-local Python did not initialize, so this attempt was not graded. Retry when the runtime is available.'
            : result.timedOut
              ? 'The learner code exceeded the five-second limit. This attempt was not graded; reduce or bound the work, then retry.'
              : 'Fix the Python execution error first, then retry the same task.'
        const feedback =
          result.failureKind === 'initialization'
            ? deterministicFeedback
            : await tutorReply(deterministicFeedback, operationGeneration)
        if (!isCurrentOperation(operationGeneration) || feedback === undefined) return
        setState((current) => ({
          ...current,
          chat: [...current.chat, message('tutor', feedback)],
        }))
        if (result.failureKind === 'initialization') setError(result.stderr)
        return
      }
      const evaluation = evaluatePattern(submittedTarget, submittedDraft)
      if (!evaluation.correct) {
        const feedback = await tutorReply(evaluation.feedback, operationGeneration)
        if (!isCurrentOperation(operationGeneration) || feedback === undefined) return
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
        mastery: updateMastery(current.mastery, submittedTarget),
        requestCollapsed: false,
        chat: [],
      }))
      setRunResult(undefined)
    } finally {
      if (isCurrentOperation(operationGeneration)) setSubmitting(false)
    }
  }

  async function sendNote(kind: 'note' | 'idk') {
    if (!target) return
    const operationGeneration = operationGenerationRef.current
    const userText =
      kind === 'idk' ? "I don't know yet." : note.trim()
    if (!userText) return
    update({
      requestCollapsed: true,
      chat: [...state.chat, message('user', userText)],
    })
    setNote('')
    const hint = await tutorReply(smallestHint(target), operationGeneration)
    if (!isCurrentOperation(operationGeneration) || hint === undefined) return
    setState((current) => ({
      ...current,
      chat: [
        ...current.chat,
        message('tutor', `${hint} What line would you write first?`),
      ],
    }))
  }

  async function enableAi(model: Exclude<AiModel, 'none'>) {
    const aiGeneration = ++aiGenerationRef.current
    const operationGeneration = operationGenerationRef.current
    setAiRuntimeStatus('loading')
    setAiStatus(`Preparing ${AI_MODEL_LABELS[model]} in this browser…`)
    setError('')
    try {
      await loadLocalAi(model, (status) => {
        if (isCurrentOperation(operationGeneration) && aiGenerationRef.current === aiGeneration) setAiStatus(status)
      })
      if (aiGenerationRef.current !== aiGeneration) return
      if (!isCurrentOperation(operationGeneration)) {
        await unloadLocalAi()
        return
      }
      update({ aiModel: model })
      setAiRuntimeStatus('ready')
      setAiStatus(
        `${AI_MODEL_LABELS[model]} is ready locally. Deterministic checks still decide mastery.`,
      )
    } catch (loadError) {
      if (!isCurrentOperation(operationGeneration) || aiGenerationRef.current !== aiGeneration) return
      setAiRuntimeStatus(hasWebGpu() ? 'error' : 'unsupported')
      setAiStatus('Local AI is unavailable. Deterministic tutoring is still active.')
      setError(
        loadError instanceof Error
          ? loadError.message
          : 'Local AI could not be loaded.',
      )
    }
  }

  async function disableAi(removeCache = false) {
    aiGenerationRef.current += 1
    const operationGeneration = operationGenerationRef.current
    await unloadLocalAi()
    if (!isCurrentOperation(operationGeneration)) return
    update({ aiModel: 'none' })
    setAiRuntimeStatus(hasWebGpu() ? 'off' : 'unsupported')
    setAiStatus('Local AI is off. Deterministic tutoring remains active.')
    if (removeCache) {
      try {
        await deleteLocalAiCache()
        setAiStatus('Local model caches deleted. Deterministic tutoring remains active.')
      } catch (cacheError) {
        setError(cacheError instanceof Error ? cacheError.message : 'Could not delete the local model caches.')
      }
    }
  }

  function clearProgress() {
    aiGenerationRef.current += 1
    operationGenerationRef.current += 1
    stopPython()
    void unloadLocalAi()
    resetState()
    setState(fallbackState)
    setPythonStatus('idle')
    setAiRuntimeStatus(hasWebGpu() ? 'off' : 'unsupported')
    setAiStatus('')
    setRunResult(undefined)
    setError('')
    setNote('')
    setRunning(false)
    setSubmitting(false)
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
        <div className="desktop-toolbar" aria-label="Workspace controls">
          <span className={`runtime-status runtime-${pythonStatus}`}>
            <i aria-hidden="true" />
            <span aria-live="polite">{PYTHON_STATUS_LABELS[pythonStatus]}</span>
          </span>
          <span className={`runtime-status runtime-${aiRuntimeStatus}`}>
            <i aria-hidden="true" />
            <span aria-live="polite">{AI_STATUS_LABELS[aiRuntimeStatus]}</span>
          </span>
          <button
            type="button"
            onClick={() => setPanesSwapped((swapped) => !swapped)}
            title="Swap the Python editor and tutor panes"
          >
            Swap panes
          </button>
          <button className="danger" type="button" onClick={clearProgress}>
            Reset mastery
          </button>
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

      <section
        className={`workspace${panesSwapped ? ' panes-swapped' : ''}`}
        aria-label="DSA mastery workspace"
      >
        {(() => {
          const referencePane = (
            <aside
              className={`workspace-pane reference-pane${
                state.view === 'reference' ? ' active' : ''
              }`}
              aria-label={VIEW_LABELS.reference}
              key="reference"
            >
          <h1 ref={referenceHeadingRef} tabIndex={-1}>
            {VIEW_LABELS.reference}
          </h1>
          <div className="pane-content reference-view">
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
            </aside>
          )

          const editorPane = (
            <article
              className={`workspace-pane editor-pane${
                state.view === 'editor' ? ' active' : ''
              }`}
              aria-label={VIEW_LABELS.editor}
              key="editor"
            >
          <h1 ref={editorHeadingRef} tabIndex={-1}>
            Python Editor
          </h1>
          <div className="pane-content editor-view">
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
                disabled={!state.draft.trim() || running || submitting}
                onClick={() => void execute()}
              >
                {running
                  ? pythonStatus === 'initializing'
                    ? 'Loading browser Python…'
                    : 'Running locally…'
                  : 'Run in browser'}
              </button>
              <button
                className="primary"
                type="button"
                disabled={!target || !state.draft.trim() || submitting || running}
                onClick={() => void submitAttempt()}
              >
                {submitting ? 'Checking…' : 'Submit'}
              </button>
            </div>
            <p className={`python-capability runtime-${pythonStatus}`} role="status">
              {PYTHON_STATUS_LABELS[pythonStatus]}. Code runs locally with Pyodide;
              the first run downloads the browser runtime separately from the
              five-second learner-code limit.
            </p>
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
            </article>
          )

          const tutorPane = (
            <article
              className={`workspace-pane tutor-pane${
                state.view === 'tutor' ? ' active' : ''
              }`}
              aria-label={VIEW_LABELS.tutor}
              key="tutor"
            >
          <h1 ref={tutorHeadingRef} tabIndex={-1}>
            {VIEW_LABELS.tutor}
          </h1>
          <div className="pane-content tutor-view">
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
              <div className="runtime-card-heading">
                <strong>Optional browser-local AI</strong>
                <span className={`capability-badge runtime-${aiRuntimeStatus}`}>
                  {AI_STATUS_LABELS[aiRuntimeStatus]}
                </span>
              </div>
              <p>
                Deterministic checks grade every exercise. Optional WebLLM only adds
                non-authoritative hint wording on this device. It runs without sign-in.
                Activating a model downloads hundreds of MB and requires compatible
                WebGPU hardware. Phone support is not guaranteed.
              </p>
              {aiRuntimeStatus === 'unsupported' && (
                <small>
                  This browser does not expose WebGPU. Browser-local Python and deterministic
                  tutoring remain available.
                </small>
              )}
              {hasWebGpu() && state.aiModel === 'none' && aiRuntimeStatus !== 'loading' && (
                <div className="ai-options">
                  <button type="button" onClick={() => void enableAi('smollm')}>
                    Download SmolLM2 360M · smaller model
                  </button>
                  <button type="button" onClick={() => void enableAi('llama')}>
                    Download Llama 3.2 1B · high-memory device
                  </button>
                </div>
              )}
              {state.aiModel !== 'none' &&
                (aiRuntimeStatus === 'paused' || aiRuntimeStatus === 'error') && (
                  <div className="ai-options">
                    <button
                      type="button"
                      onClick={() =>
                        void enableAi(state.aiModel as Exclude<AiModel, 'none'>)
                      }
                    >
                      Load {AI_MODEL_LABELS[state.aiModel as Exclude<AiModel, 'none'>]} locally
                    </button>
                    <button type="button" onClick={() => void disableAi()}>
                      Use deterministic mode only
                    </button>
                  </div>
                )}
              {(aiRuntimeStatus === 'ready' || aiRuntimeStatus === 'loading') && (
                <button
                  type="button"
                  onClick={() => void disableAi()}
                >
                  {aiRuntimeStatus === 'loading' ? 'Cancel download' : 'Turn off and unload'}
                </button>
              )}
              <button type="button" onClick={() => void disableAi(true)}>
                Delete local model caches
              </button>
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
            </article>
          )

          return panesSwapped
            ? [referencePane, tutorPane, editorPane]
            : [referencePane, editorPane, tutorPane]
        })()}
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
