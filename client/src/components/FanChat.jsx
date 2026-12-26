import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { ChatIcon } from './Icons.jsx';

const MAX_CHAT_LENGTH = 300;

function formatTime(iso) {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export default function FanChat({
  matchId = 'demo',
  messages = [],
  loading,
  loadError,
  onRequestAuth,
}) {
  const { isAuthenticated, apiFetch } = useAuth();
  const [text, setText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [retryCountdown, setRetryCountdown] = useState(0);
  const [unreadCount, setUnreadCount] = useState(0);

  const listRef = useRef(null);
  const isNearBottomRef = useRef(true);
  const prevLenRef = useRef(messages.length);

  useEffect(() => {
    if (retryCountdown <= 0) return;
    const id = setTimeout(() => setRetryCountdown((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(id);
  }, [retryCountdown]);

  useEffect(() => {
    const el = listRef.current;
    const added = messages.length - prevLenRef.current;
    prevLenRef.current = messages.length;

    if (!el || added <= 0) return;
    if (isNearBottomRef.current) {
      el.scrollTop = el.scrollHeight;
      setUnreadCount(0);
    } else {
      setUnreadCount((c) => c + added);
    }
  }, [messages.length]);

  function handleScroll() {
    const el = listRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const near = distanceFromBottom < 80;
    isNearBottomRef.current = near;
    if (near && unreadCount > 0) {
      setUnreadCount(0);
    }
  }

  function jumpToLatest() {
    const el = listRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    isNearBottomRef.current = true;
    setUnreadCount(0);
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
        setError(`Rate limit reached (5 per 10s). Try again in ${seconds}s.`);
        return;
      }

      if (!res.ok) {
        setError(data.error || 'Could not send message.');
        return;
      }

      setText('');
      setNotice('Message sent.');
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
      className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4 shadow-sm sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ChatIcon className="h-4 w-4 text-emerald-400" />
          <h2 id="chat-heading" className="text-sm font-semibold text-white sm:text-base">
            Fan Chat
          </h2>
        </div>
        <span className="text-[11px] text-slate-400">AI-moderated • 5 / 10s</span>
      </div>

      {loadError && (
        <div role="alert" className="mt-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          Chat history failed to load: {loadError}
        </div>
      )}

      <div className="relative mt-4">
        <div
          ref={listRef}
          onScroll={handleScroll}
          aria-label="Approved fan chat messages"
          className="krik-scroll h-72 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/60 p-3"
        >
          {loading && messages.length === 0 ? (
            <p role="status" className="text-sm text-slate-400">Loading chat history…</p>
          ) : messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center">
              <p className="text-sm font-medium text-slate-300">Quiet in the stands</p>
              <p className="mt-1 text-xs text-slate-500">Be the first fan to drop a cheer!</p>
            </div>
          ) : (
            <ul className="space-y-2.5">
              {messages.map((msg) => (
                <li
                  key={msg.id}
                  className="rounded-xl border border-slate-800/80 bg-slate-900/75 px-3 py-2 text-sm"
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="flex items-center gap-2 font-semibold text-emerald-300">
                      <span
                        aria-hidden="true"
                        className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500/15 text-[10px] font-bold uppercase text-emerald-200"
                      >
                        {(msg.name || '?')[0]}
                      </span>
                      <span className="truncate">{msg.name}</span>
                    </span>
                    <span className="shrink-0 text-[10px] text-slate-500 tabular-nums">
                      {formatTime(msg.createdAt)}
                    </span>
                  </div>
                  <p className="mt-1 break-words text-slate-200">{msg.text}</p>
                </li>
              ))}
            </ul>
          )}
        </div>

        {unreadCount > 0 && (
          <button
            type="button"
            onClick={jumpToLatest}
            className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full border border-emerald-400/50 bg-slate-900/95 px-3 py-1 text-xs font-semibold text-emerald-300 shadow-lg hover:bg-slate-800"
          >
            {unreadCount} new message{unreadCount === 1 ? '' : 's'} ↓
          </button>
        )}
      </div>

      <div className="mt-3">
        {!isAuthenticated ? (
          <div className="flex flex-col items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/50 p-3 sm:flex-row">
            <p className="text-xs text-slate-300">Sign in to post in live fan chat.</p>
            <button
              type="button"
              onClick={onRequestAuth}
              className="inline-flex min-h-[38px] items-center justify-center rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400"
            >
              Sign in
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-2">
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
            <div className="flex gap-2">
              <input
                id="fan-chat-input"
                type="text"
                value={text}
                onChange={(e) => setText(e.target.value)}
                maxLength={MAX_CHAT_LENGTH}
                disabled={isSending || retryCountdown > 0}
                placeholder="Cheer your team…"
                className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-emerald-400 disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={isSending || retryCountdown > 0 || text.trim().length === 0}
                className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {retryCountdown > 0 ? `${retryCountdown}s` : isSending ? 'Sending…' : 'Send'}
              </button>
            </div>
            <p className="text-right text-[11px] text-slate-500 tabular-nums">
              {text.length} / {MAX_CHAT_LENGTH}
            </p>
          </form>
        )}
      </div>
    </section>
  );
}
