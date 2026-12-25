import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Loader2,
  MessageSquare,
  Play,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CaseMode,
  CastTargetType,
  CleaningStep,
  CleaningStepType,
  DuplicateKeep,
  ImputeStrategy,
  PipelineResult,
} from '../engine/types';
import { createStepId } from '../utils/format';

interface SuggestedAction {
  type: CleaningStepType;
  label: string;
  reason: string;
  columns?: string[];
  strategy?: ImputeStrategy;
  constantValue?: string;
  caseMode?: CaseMode;
  targetType?: CastTargetType;
  keep?: DuplicateKeep;
  how?: 'any' | 'all';
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  actions?: SuggestedAction[];
  appliedActionKeys?: string[];
}

interface AiAssistantWidgetProps {
  datasetName: string;
  result: PipelineResult;
  steps: CleaningStep[];
  isRunning: boolean;
  onApplyStep: (step: CleaningStep) => void;
}

const VALID_TYPES: ReadonlySet<string> = new Set([
  'normalize_placeholders',
  'strip_whitespace',
  'case_normalize',
  'drop_duplicates',
  'fill_missing',
  'drop_missing_rows',
  'drop_columns',
  'cast_type',
  'auto_cast',
]);

function buildDatasetContext(datasetName: string, result: PipelineResult, steps: CleaningStep[]) {
  return {
    datasetName,
    originalMetrics: result.originalMetrics,
    cleanedMetrics: result.cleanedMetrics,
    appliedSteps: steps.filter((s) => s.enabled).map((s) => s.label),
    columns: result.columnStats.map((c) => ({
      name: c.name,
      dtype: c.dtype,
      role: c.role,
      nullCount: c.nullCount,
      nullPct: c.nullPct,
      uniqueCount: c.uniqueCount,
      whitespaceCount: c.whitespaceCount,
      inferredHint: c.inferredHint ?? null,
      sampleValues: c.sampleValues.slice(0, 3),
      numeric: c.numeric
        ? {
            min: c.numeric.min,
            median: c.numeric.median,
            mean: c.numeric.mean,
            max: c.numeric.max,
            std: c.numeric.std,
            iqr: c.numeric.iqr,
            outlierCount: c.numeric.outlierCount,
          }
        : undefined,
      mode: c.mode ?? undefined,
    })),
  };
}

function toCleaningStep(action: SuggestedAction, validColumns: string[]): CleaningStep | null {
  if (!VALID_TYPES.has(action.type)) return null;
  const filteredCols = Array.isArray(action.columns)
    ? action.columns.filter((c) => validColumns.includes(c))
    : undefined;

  return {
    id: createStepId(),
    type: action.type,
    label: action.label,
    enabled: true,
    params: {
      columns: filteredCols && filteredCols.length > 0 ? filteredCols : undefined,
      strategy: action.strategy,
      constantValue: action.constantValue,
      caseMode: action.caseMode,
      targetType: action.targetType,
      keep: action.keep,
      how: action.how,
      collapseSpaces: true,
      stripSymbols: true,
    },
    appliedAt: Date.now(),
  };
}

export function AiAssistantWidget({
  datasetName,
  result,
  steps,
  isRunning,
  onApplyStep,
}: AiAssistantWidgetProps) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastPrompt, setLastPrompt] = useState<string>('');
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, loading, open]);

  const starterPrompts = [
    'What data quality issues should I fix first?',
    'Which columns need type casting or trimming?',
    result.cleanedMetrics.missingCells > 0
      ? 'Should I use mean, median, or mode for missing values?'
      : 'Summarize the key patterns in this cleaned dataset.',
  ];

  const sendMessage = async (textOverride?: string) => {
    const prompt = (textOverride ?? input).trim();
    if (!prompt || loading) return;

    setError(null);
    setLastPrompt(prompt);
    if (!textOverride) setInput('');

    const userMsg: ChatMessage = {
      id: `msg_u_${Date.now()}`,
      role: 'user',
      text: prompt,
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setLoading(true);

    try {
      const response = await fetch('/api/assistant/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: prompt,
          history: messages.slice(-6).map((m) => ({ role: m.role, text: m.text })),
          datasetContext: buildDatasetContext(datasetName, result, steps),
        }),
      });

      const data = (await response.json()) as {
        reply?: string;
        suggestedActions?: SuggestedAction[];
        error?: string;
      };

      if (!response.ok) {
        throw new Error(data.error || `Request failed (${response.status})`);
      }

      const assistantMsg: ChatMessage = {
        id: `msg_a_${Date.now()}`,
        role: 'assistant',
        text: data.reply || 'Here is what I found for your dataset.',
        actions: Array.isArray(data.suggestedActions) ? data.suggestedActions : [],
        appliedActionKeys: [],
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach the AI assistant.');
    } finally {
      setLoading(false);
    }
  };

  const handleApplySuggestedAction = (msgId: string, action: SuggestedAction, actionIdx: number) => {
    const step = toCleaningStep(action, result.columns);
    if (!step) return;
    onApplyStep(step);
    const key = `${msgId}_${actionIdx}`;
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId
          ? { ...m, appliedActionKeys: [...(m.appliedActionKeys ?? []), key] }
          : m,
      ),
    );
  };

  return (
    <div className="fixed bottom-4 right-4 z-40 flex flex-col items-end">
      {open && (
        <section
          aria-label="Data cleaning AI assistant"
          className="mb-3 w-[calc(100vw-2rem)] sm:w-[400px] h-[520px] max-h-[calc(100vh-6.5rem)] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl flex flex-col overflow-hidden"
        >
          {/* Header */}
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Data Assistant
              </h2>
              <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                {datasetName} · schema summary only
              </p>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setMessages([]);
                    setError(null);
                  }}
                  title="Clear conversation"
                  aria-label="Clear conversation"
                  className="p-1.5 rounded-md text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close assistant"
                className="p-1.5 rounded-md text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Conversation body */}
          <div ref={scrollRef} className="flex-1 overflow-y-auto clean-scroll p-4 space-y-4">
            {messages.length === 0 && !loading && (
              <div className="space-y-4">
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  Ask questions about missing values, outliers, type casting, or cleaning steps. Responses use only your dataset schema and summary statistics—never raw rows.
                </p>
                <div className="space-y-2">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Suggested questions
                  </div>
                  {starterPrompts.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => void sendMessage(prompt)}
                      className="w-full text-left px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-blue-400 dark:hover:border-blue-600 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-xs text-slate-800 dark:text-slate-200 transition-colors"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[92%] rounded-lg px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                    msg.role === 'user'
                      ? 'bg-blue-700 text-white'
                      : 'bg-slate-100 dark:bg-slate-800/90 text-slate-800 dark:text-slate-200'
                  }`}
                >
                  {msg.text}
                </div>

                {msg.actions && msg.actions.length > 0 && (
                  <div className="mt-2 w-full space-y-1.5">
                    {msg.actions.map((act, idx) => {
                      const actionKey = `${msg.id}_${idx}`;
                      const isApplied = msg.appliedActionKeys?.includes(actionKey);
                      const valid = toCleaningStep(act, result.columns) !== null;
                      if (!valid) return null;
                      return (
                        <div
                          key={actionKey}
                          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 flex items-start justify-between gap-2.5"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                              {act.label}
                            </div>
                            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                              {act.reason}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={isApplied || isRunning}
                            onClick={() => handleApplySuggestedAction(msg.id, act, idx)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                              isApplied
                                ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400'
                                : 'bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white disabled:opacity-50'
                            }`}
                          >
                            {isApplied ? (
                              <>
                                <Check className="w-3 h-3" />
                                <span>Applied</span>
                              </>
                            ) : (
                              <>
                                <Play className="w-3 h-3" />
                                <span>Apply</span>
                              </>
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}

            {loading && (
              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Analyzing dataset summary...</span>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-3 text-xs text-red-800 dark:text-red-200 space-y-2"
              >
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
                  <span>{error}</span>
                </div>
                {lastPrompt && (
                  <button
                    type="button"
                    onClick={() => void sendMessage(lastPrompt)}
                    className="font-medium underline hover:no-underline"
                  >
                    Retry last question
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Input composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage();
            }}
            className="p-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center gap-2 shrink-0"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={loading}
              placeholder="Ask about your data or next step..."
              aria-label="Ask the data cleaning assistant"
              className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              aria-label="Send message"
              className="p-2 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white disabled:opacity-40 transition-colors shrink-0"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </section>
      )}

      {/* Floating Toggle Button */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white text-sm font-medium shadow-lg transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-950"
      >
        {open ? <X className="w-4 h-4" /> : <MessageSquare className="w-4 h-4" />}
        <span>{open ? 'Close assistant' : 'Ask assistant'}</span>
      </button>
    </div>
  );
}
