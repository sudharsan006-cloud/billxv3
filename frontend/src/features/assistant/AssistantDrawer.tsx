import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight,
  Bot,
  Database,
  Send,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';

interface AssistantMetric {
  label: string;
  value: string;
}

interface AssistantColumn {
  key: string;
  label: string;
}

interface AssistantClarification {
  label: string;
  question: string;
}

interface AssistantPayload {
  title: string;
  summary: string;
  metrics: AssistantMetric[];
  columns: AssistantColumn[];
  rows: Array<Record<string, string | number>>;
  source: string;
  asOf: string;
  link: string | null;
  projectCode: string | null;
  mode: 'ai' | 'direct';
  provider: string;
  tool: string;
  clarifications?: AssistantClarification[];
  redacted?: boolean;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text?: string;
  payload?: AssistantPayload;
  error?: boolean;
}

interface Props {
  activeProjectId: string | null;
  activeProjectCode?: string | null;
}

export function AssistantDrawer({ activeProjectId, activeProjectCode }: Props) {
  const { t } = useTranslation();
  const { user, can } = useAuth();
  const navigate = useNavigate();

  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [aiStatus, setAiStatus] = useState<{ aiEnabled: boolean; providersConfigured: string[] } | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    api
      .get('/assistant/status')
      .then((res) => setAiStatus(res.data?.data ?? null))
      .catch(() => setAiStatus({ aiEnabled: false, providersConfigured: [] }));
    const timer = setTimeout(() => inputRef.current?.focus(), 60);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const starterPrompts: string[] = [
    t('assistant.promptProjects'),
    ...(can('boq:read') ? [t('assistant.promptBoq')] : []),
    ...(can('rabill:read') ? [t('assistant.promptRaPending')] : []),
    ...(can('inventory:read') ? [t('assistant.promptInventory')] : []),
    ...(can('fleet:read') ? [t('assistant.promptFleet')] : []),
    ...(can('analytics:evm:read') ? [t('assistant.promptEvm')] : []),
  ].slice(0, 5);

  const askQuestion = async (rawQuestion: string) => {
    const question = rawQuestion.trim();
    if (!question || sending) return;
    const userMsg: ChatMessage = { id: `u-${Date.now()}`, role: 'user', text: question };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setSending(true);
    try {
      const res = await api.post('/assistant/ask', {
        question,
        projectId: activeProjectId || null,
      });
      const payload: AssistantPayload = res.data.data;
      setMessages((prev) => [
        ...prev,
        { id: `a-${Date.now()}`, role: 'assistant', payload },
      ]);
    } catch (err: unknown) {
      const errText =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
        t('assistant.errorFallback');
      setMessages((prev) => [
        ...prev,
        { id: `e-${Date.now()}`, role: 'assistant', text: errText, error: true },
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    askQuestion(input);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t('assistant.openLabel')}
        className="fixed right-4 bottom-20 md:bottom-5 z-40 inline-flex items-center gap-2 px-4 py-3 rounded-full bg-slate-900 hover:bg-slate-800 text-amber-400 shadow-lg border border-slate-700 text-sm font-bold min-h-[48px] transition-colors"
      >
        <Bot className="w-5 h-5" aria-hidden="true" />
        <span className="hidden sm:inline">{t('assistant.button')}</span>
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-950/40"
          role="dialog"
          aria-modal="true"
          aria-label={t('assistant.title')}
        >
          <div className="absolute inset-0" onClick={() => setOpen(false)} aria-hidden="true" />
          <section className="relative z-10 w-full max-w-md bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col">
            {/* Header */}
            <header className="px-4 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2 font-bold text-sm">
                  <Bot className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
                  <span className="truncate">{t('assistant.title')}</span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-300">
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-800 text-emerald-300 font-semibold">
                    {aiStatus?.aiEnabled ? (
                      <>
                        <Sparkles className="w-3 h-3" aria-hidden="true" />
                        <span>{t('assistant.modeAi')}</span>
                      </>
                    ) : (
                      <>
                        <Database className="w-3 h-3" aria-hidden="true" />
                        <span>{t('assistant.modeDirect')}</span>
                      </>
                    )}
                  </span>
                  <span className="inline-flex items-center gap-1 text-slate-300">
                    <ShieldCheck className="w-3 h-3 text-amber-400" aria-hidden="true" />
                    <span>{t('assistant.readOnlyBadge')}</span>
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={t('assistant.closeLabel')}
                className="p-2 rounded-lg hover:bg-slate-800 text-slate-200 min-w-[40px] min-h-[40px] flex items-center justify-center"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </header>

            {/* Context Bar */}
            <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600 flex items-center justify-between">
              <span className="truncate">
                {activeProjectCode
                  ? `${t('assistant.contextLabel')}: ${activeProjectCode}`
                  : t('assistant.allAccessible')}
              </span>
              <span className="font-semibold text-slate-800">{user ? t(`roles.${user.role}`) : ''}</span>
            </div>

            {aiStatus?.aiEnabled && (
              <div className="px-4 py-1.5 bg-amber-50 border-b border-amber-200 text-[11px] font-medium text-amber-900">
                {t('assistant.externalAiNotice')}
              </div>
            )}

            {/* Messages */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50/60">
              {messages.length === 0 && (
                <div className="space-y-3">
                  <div className="rounded-xl border border-slate-200 bg-white p-3.5 text-xs text-slate-700 leading-relaxed">
                    <p className="font-bold text-slate-900 mb-1">{t('assistant.welcomeTitle')}</p>
                    <p>{t('assistant.welcomeBody')}</p>
                  </div>
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wide px-1">
                      {t('assistant.suggestedTitle')}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {starterPrompts.map((prompt) => (
                        <button
                          key={prompt}
                          type="button"
                          onClick={() => askQuestion(prompt)}
                          className="text-left text-xs font-medium px-3 py-2 rounded-lg bg-white border border-slate-300 hover:border-amber-500 hover:bg-amber-50 text-slate-800 transition-colors"
                        >
                          {prompt}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  {msg.role === 'user' ? (
                    <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-slate-900 text-white px-3.5 py-2.5 text-xs font-medium">
                      {msg.text}
                    </div>
                  ) : msg.error ? (
                    <div className="max-w-[92%] rounded-xl border border-red-200 bg-red-50 text-red-900 px-3.5 py-2.5 text-xs">
                      {msg.text}
                    </div>
                  ) : msg.payload ? (
                    <article className="w-full rounded-xl border border-slate-200 bg-white shadow-sm p-3.5 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-xs font-bold text-slate-900">{msg.payload.title}</h3>
                        <span className="shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                          {msg.payload.mode === 'ai' ? msg.payload.provider : 'DB Direct'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600">{msg.payload.summary}</p>

                      {msg.payload.metrics.length > 0 && (
                        <div className="grid grid-cols-2 gap-1.5">
                          {msg.payload.metrics.map((mt) => (
                            <div
                              key={mt.label}
                              className="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1.5"
                            >
                              <div className="text-[10px] text-slate-500 font-semibold">{mt.label}</div>
                              <div className="text-xs font-bold text-slate-900 break-words">{mt.value}</div>
                            </div>
                          ))}
                        </div>
                      )}

                      {msg.payload.columns.length > 0 && msg.payload.rows.length > 0 && (
                        <div className="overflow-x-auto border border-slate-200 rounded-lg">
                          <table className="w-full text-[11px] text-left">
                            <thead className="bg-slate-50 border-b border-slate-200 text-slate-700">
                              <tr>
                                {msg.payload.columns.map((col) => (
                                  <th key={col.key} className="px-2 py-1.5 font-semibold whitespace-nowrap">
                                    {col.label}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {msg.payload.rows.map((row, idx) => (
                                <tr key={idx}>
                                  {msg.payload!.columns.map((col) => (
                                    <td key={col.key} className="px-2 py-1.5 whitespace-nowrap text-slate-800">
                                      {row[col.key] ?? '—'}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}

                      {msg.payload.clarifications && msg.payload.clarifications.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {msg.payload.clarifications.map((cl) => (
                            <button
                              key={cl.question}
                              type="button"
                              onClick={() => askQuestion(cl.question)}
                              className="text-xs font-semibold px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300"
                            >
                              {cl.label}
                            </button>
                          ))}
                        </div>
                      )}

                      <div className="pt-1 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500">
                        <span>
                          {t('assistant.sourceLabel')}: {msg.payload.source}
                          {msg.payload.redacted ? ' · Financials redacted' : ''}
                        </span>
                        {msg.payload.link && (
                          <button
                            type="button"
                            onClick={() => {
                              setOpen(false);
                              navigate(msg.payload!.link!);
                            }}
                            className="inline-flex items-center gap-1 font-bold text-amber-700 hover:text-amber-800"
                          >
                            <span>{t('assistant.openView')}</span>
                            <ArrowRight className="w-3 h-3" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </article>
                  ) : null}
                </div>
              ))}

              {sending && (
                <div className="text-xs text-slate-500 px-2">{t('assistant.thinking')}</div>
              )}
              <div ref={listEndRef} />
            </div>

            {/* Composer */}
            <form
              onSubmit={handleSubmit}
              className="p-3 border-t border-slate-200 bg-white flex items-center gap-2"
            >
              <label htmlFor="billx-assistant-input" className="sr-only">
                {t('assistant.inputPlaceholder')}
              </label>
              <input
                ref={inputRef}
                id="billx-assistant-input"
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={t('assistant.inputPlaceholder')}
                className="flex-1 px-3 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
              <button
                type="submit"
                disabled={sending || !input.trim()}
                aria-label={t('assistant.sendLabel')}
                className="px-3.5 py-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:bg-slate-300 text-white font-semibold min-h-[42px] inline-flex items-center justify-center"
              >
                <Send className="w-4 h-4" aria-hidden="true" />
              </button>
            </form>
          </section>
        </div>
      )}
    </>
  );
}
