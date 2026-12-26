import { useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';

const SUGGESTED_QUESTIONS = [
  'Who is the top scorer?',
  'Who has the most wickets?',
  'What is the current run rate?',
  'How many runs came in the last over?',
  'How many fours and sixes?',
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
      setError('Please enter a question (at least 2 characters).');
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
        setError(data.error || 'Could not answer the question right now.');
        return;
      }
      setAnswer(typeof data.answer === 'string' ? data.answer : 'No answer returned.');
    } catch (err) {
      setAnswer('');
      setError(err instanceof Error ? err.message : 'Network error contacting match Q&A.');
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
      className="rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="ask-heading" className="text-base font-semibold text-white">
            Ask the Match
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Grounded strictly in stored simulated match statistics — never invents numbers.
          </p>
        </div>
        <span className="rounded-full border border-indigo-500/40 bg-indigo-500/10 px-2.5 py-0.5 text-xs font-medium text-indigo-300">
          Verified Data Q&amp;A
        </span>
      </div>

      <div className="mt-3 flex flex-wrap gap-2" aria-label="Suggested questions">
        {SUGGESTED_QUESTIONS.map((q) => (
          <button
            key={q}
            type="button"
            disabled={isLoading}
            onClick={() => {
              setQuestion(q);
              submitQuestion(q);
            }}
            className="rounded-full border border-slate-700 bg-slate-950/60 px-3 py-1 text-xs text-slate-300 transition hover:border-indigo-400/60 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400 disabled:opacity-50"
          >
            {q}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-2 sm:flex-row">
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
          placeholder="Ask about score, top scorer, wickets, run rate, extras…"
          className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-indigo-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/50 disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={isLoading || question.trim().length < 2}
          className="inline-flex items-center justify-center rounded-lg bg-indigo-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-indigo-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isLoading ? 'Asking…' : 'Ask'}
        </button>
      </form>

      {error && (
        <div
          role="alert"
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-300"
        >
          <span>{error}</span>
          {askedQuestion && (
            <button
              type="button"
              onClick={() => submitQuestion(askedQuestion)}
              className="rounded border border-rose-400/40 px-2 py-0.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/20"
            >
              Retry
            </button>
          )}
        </div>
      )}

      {answer && !error && (
        <div
          role="status"
          aria-live="polite"
          className="mt-4 rounded-xl border border-slate-800 bg-slate-950/70 p-4 text-sm"
        >
          {askedQuestion && (
            <p className="text-xs font-medium text-slate-400">Q: {askedQuestion}</p>
          )}
          <p className="mt-1.5 text-slate-100">{answer}</p>
        </div>
      )}
    </section>
  );
}
