import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';

const MAX_CHAT_LENGTH = 300;

function formatTime(iso) {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export default function FanChat({ matchId = 'demo', messages = [], loading, loadError }) {
  const { isAuthenticated, apiFetch } = useAuth();
  const [text, setText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [retryCountdown, setRetryCountdown] = useState(0);

  const listRef = useRef(null);
  const isNearBottomRef = useRef(true);

  useEffect(() => {
    if (retryCountdown <= 0) return;
    const id = setTimeout(() => setRetryCountdown((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(id);
  }, [retryCountdown]);

  useEffect(() => {
    const el = listRef.current;
    if (!el || !isNearBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  function handleScroll() {
    const el = listRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    isNearBottomRef.current = distanceFromBottom < 80;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (!isAuthenticated || isSending || retryCountdown > 0) return;

    const trimmed = text.trim();
    if (!trimmed) {
      setError('Please enter a message.');
      return;
    }
    if (trimmed.length > MAX_CHAT_LENGTH) {
      setError(`Message must not exceed ${MAX_CHAT_LENGTH} characters.`);
      return;
    }

    setIsSending(true);
    setError('');
    setNotice('');

    try {
      const res = await apiFetch(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
        method: 'POST',
        body: JSON.stringify({ text: trimmed }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.status === 422) {
        setError(
          data?.details?.[0]?.message
            ? `Blocked by safety moderation: ${data.details[0].message}`
            : 'Message blocked by chat safety moderation.'
        );
        return;
      }

      if (res.status === 429) {
        const headerVal = Number(res.headers.get('Retry-After'));
        const seconds = Number.isFinite(headerVal) && headerVal > 0 ? Math.ceil(headerVal) : 10;
        setRetryCountdown(seconds);
        setError(`Rate limit reached (5 messages per 10s). Try again in ${seconds}s.`);
        return;
      }

      if (!res.ok) {
        setError(data.error || 'Could not send message.');
        return;
      }

      setText('');
      setNotice('Message posted.');
      isNearBottomRef.current = true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error sending message.');
    } finally {
      setIsSending(false);
    }
  }

  return (
    <section
      aria-labelledby="chat-heading"
      className="rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="chat-heading" className="text-base font-semibold text-white">
            Live Fan Chat
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            AI-moderated • Limit: 5 messages per 10 seconds.
          </p>
        </div>
        <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-xs text-slate-300">
          {messages.length} shown
        </span>
      </div>

      {loadError && (
        <div role="alert" className="mt-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
          Chat history failed to load: {loadError}
        </div>
      )}

      <div
        ref={listRef}
        onScroll={handleScroll}
        aria-label="Chat messages"
        className="mt-4 h-64 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/60 p-3"
      >
        {loading && messages.length === 0 ? (
          <p role="status" className="text-sm text-slate-400">Loading chat history…</p>
        ) : messages.length === 0 ? (
          <p className="text-sm text-slate-500">No messages yet. Be the first fan to cheer!</p>
        ) : (
          <ul className="space-y-2.5">
            {messages.map((msg) => (
              <li
                key={msg.id}
                className="rounded-lg border border-slate-800/80 bg-slate-900/70 px-3 py-2 text-sm"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-semibold text-emerald-300">{msg.name}</span>
                  <span className="text-[11px] text-slate-500 tabular-nums">
                    {formatTime(msg.createdAt)}
                  </span>
                </div>
                <p className="mt-0.5 break-words text-slate-200">{msg.text}</p>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="mt-4">
        {!isAuthenticated ? (
          <p className="rounded-xl border border-slate-800 bg-slate-950/50 px-4 py-3 text-sm text-slate-300">
            Sign in below to join the live fan chat.
          </p>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-2.5">
            {error && (
              <div role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                {error}
                {retryCountdown > 0 && ` (${retryCountdown}s remaining)`}
              </div>
            )}
            {notice && !error && (
              <p role="status" aria-live="polite" className="sr-only">
                {notice}
              </p>
            )}
            <label htmlFor="fan-chat-input" className="sr-only">
              Chat message
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id="fan-chat-input"
                type="text"
                value={text}
                onChange={(e) => setText(e.target.value)}
                maxLength={MAX_CHAT_LENGTH}
                disabled={isSending || retryCountdown > 0}
                placeholder="Cheer your team or discuss the last over…"
                className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-emerald-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/50 disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={isSending || retryCountdown > 0 || text.trim().length === 0}
                className="inline-flex items-center justify-center rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {retryCountdown > 0 ? `Wait ${retryCountdown}s` : isSending ? 'Sending…' : 'Send'}
              </button>
            </div>
            <p className="text-right text-xs text-slate-500 tabular-nums">
              {text.length} / {MAX_CHAT_LENGTH}
            </p>
          </form>
        )}
      </div>
    </section>
  );
}
