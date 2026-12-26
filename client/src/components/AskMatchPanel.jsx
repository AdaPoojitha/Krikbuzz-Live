import { useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { SparklesIcon, RefreshIcon } from './Icons.jsx';

const SUGGESTED_QUESTIONS = [
  'Who is the top scorer?',
  'Who has the most wickets?',
  'What is the current run rate?',
  'How many runs in the last over?',
  'How many fours and sixes?',
  'What is the target?',
];

export default function AskMatchPanel({ matchId = 'demo' }) {
  const { token } = useAuth();
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [askedQuestion, setAskedQuestion] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  async function submitQuestion(textToAsk) {
    const trimmed = textToAsk.trim();
    if (trimmed.length < 2) {
      setError('Please enter at least 2 characters.');
      return;
    }

    setIsLoading(true);
    setError('');
    setAskedQuestion(trimmed);

    try {
      const headers = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ question: trimmed }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setAnswer('');
        setError(data.error || 'Could not answer your question right now.');
        return;
      }
      setAnswer(typeof data.answer === 'string' ? data.answer : 'No answer returned.');
    } catch (err) {
      setAnswer('');
      setError(err instanceof Error ? err.message : 'Network error contacting Q&A.');
    } finally {
      setIsLoading(false);
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    submitQuestion(question);
  }

  return (
    <section
      aria-labelledby="ask-heading"
      className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4 shadow-sm sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <SparklesIcon className="h-4 w-4 text-purple-400" />
          <h2 id="ask-heading" className="text-sm font-semibold text-white sm:text-base">
            Ask the Match
          </h2>
        </div>
        <span className="rounded-full border border-purple-500/40 bg-purple-500/15 px-2.5 py-0.5 text-[11px] font-medium text-purple-300">
          Verified Data
        </span>
      </div>

      <p className="mt-2 text-xs text-slate-400">
        Answers strictly from stored simulated match stats. Unsupported or external questions are refused honestly.
      </p>

      <div className="mt-3 flex flex-wrap gap-1.5" aria-label="Suggested questions">
        {SUGGESTED_QUESTIONS.map((q) => (
          <button
            key={q}
            type="button"
            disabled={isLoading}
            onClick={() => {
              setQuestion(q);
              submitQuestion(q);
            }}
            className="min-h-[34px] rounded-full border border-slate-700 bg-slate-950/60 px-3 py-1 text-xs text-slate-300 transition hover:border-purple-400/60 hover:text-white disabled:opacity-50"
          >
            {q}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="mt-4 flex gap-2">
        <label htmlFor="ask-match-input" className="sr-only">
          Ask a question about this match
        </label>
        <input
          id="ask-match-input"
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          maxLength={300}
          disabled={isLoading}
          placeholder="Ask about score, top scorer, wickets…"
          className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-purple-400 disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={isLoading || question.trim().length < 2}
          className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-lg bg-purple-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-purple-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isLoading ? 'Asking…' : 'Ask'}
        </button>
      </form>

      {error && (
        <div
          role="alert"
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
        >
          <span>{error}</span>
          {askedQuestion && (
            <button
              type="button"
              onClick={() => submitQuestion(askedQuestion)}
              className="inline-flex items-center gap-1 rounded border border-rose-400/40 px-2 py-0.5 font-semibold text-rose-200 hover:bg-rose-500/20"
            >
              <RefreshIcon className="h-3 w-3" />
              Retry
            </button>
          )}
        </div>
      )}

      {answer && !error && (
        <div
          role="status"
          aria-live="polite"
          className="mt-4 rounded-xl border border-purple-500/30 bg-purple-500/10 p-3.5 text-sm"
        >
          {askedQuestion && (
            <p className="text-xs font-medium text-purple-200/80">Q: {askedQuestion}</p>
          )}
          <p className="mt-1.5 leading-relaxed text-slate-100">{answer}</p>
        </div>
      )}
    </section>
  );
}
