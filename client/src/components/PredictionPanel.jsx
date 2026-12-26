import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { TargetIcon } from './Icons.jsx';

const BUCKETS = [
  { value: '0-5', label: '0–5', sub: 'Tight over' },
  { value: '6-10', label: '6–10', sub: 'Steady over' },
  { value: '11+', label: '11+', sub: 'Big over' },
];

export default function PredictionPanel({
  matchId = 'demo',
  predictionWindow,
  leaderboard,
  onRequestAuth,
}) {
  const { user, isAuthenticated, apiFetch } = useAuth();
  const [selectedBucket, setSelectedBucket] = useState('6-10');
  const [myPredictions, setMyPredictions] = useState([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [loadingMine, setLoadingMine] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const fetchMyPredictions = useCallback(async () => {
    if (!isAuthenticated) {
      setMyPredictions([]);
      return;
    }
    setLoadingMine(true);
    try {
      const res = await apiFetch(`/api/matches/${encodeURIComponent(matchId)}/predictions/me`);
      if (!res.ok) return;
      const data = await res.json();
      setMyPredictions(Array.isArray(data.predictions) ? data.predictions : []);
    } catch {
      // Non-fatal
    } finally {
      setLoadingMine(false);
    }
  }, [isAuthenticated, apiFetch, matchId]);

  useEffect(() => {
    fetchMyPredictions();
  }, [
    fetchMyPredictions,
    predictionWindow?.cycleId,
    predictionWindow?.innings,
    predictionWindow?.eligibleOver,
    leaderboard,
  ]);

  const activeWindow = predictionWindow;
  const isOpen = Boolean(activeWindow?.open && activeWindow?.eligibleOver);

  const submittedForWindow = isOpen
    ? myPredictions.find(
        (p) =>
          p.cycleId === activeWindow.cycleId &&
          p.innings === activeWindow.innings &&
          p.over === activeWindow.eligibleOver
      )
    : null;

  async function handleSubmit(event) {
    event.preventDefault();
    if (!isAuthenticated || !isOpen || submittedForWindow) return;

    setIsSubmitting(true);
    setError('');
    setMessage('');
    try {
      const res = await apiFetch(`/api/matches/${encodeURIComponent(matchId)}/predictions`, {
        method: 'POST',
        body: JSON.stringify({
          innings: activeWindow.innings,
          over: activeWindow.eligibleOver,
          bucket: selectedBucket,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Could not submit prediction.');
        await fetchMyPredictions();
        return;
      }
      setMessage(
        `Saved "${data.prediction.bucket}" for Innings ${data.prediction.innings}, Over ${data.prediction.over}.`
      );
      setMyPredictions((prev) => [
        data.prediction,
        ...prev.filter((p) => p.id !== data.prediction.id),
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error submitting prediction.');
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section
      aria-labelledby="prediction-heading"
      className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4 shadow-sm sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <TargetIcon className="h-4 w-4 text-amber-400" />
          <h2 id="prediction-heading" className="text-sm font-semibold text-white sm:text-base">
            Over Prediction
          </h2>
        </div>
        <span
          className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
            isOpen
              ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
          }`}
        >
          {isOpen ? `Open • Inn ${activeWindow.innings}, Ov ${activeWindow.eligibleOver}` : 'Locked'}
        </span>
      </div>

      <p className="mt-2 text-xs text-slate-400">
        Exact: <strong className="text-emerald-300">10 pts</strong> • Adjacent:{' '}
        <strong className="text-amber-300">3 pts</strong> • Miss: 0 pts. Includes extras. Locks on 1st delivery (even wide/no-ball).
      </p>

      {!isAuthenticated ? (
        <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-center">
          <p className="text-sm text-slate-300">Sign in to submit your over prediction.</p>
          <button
            type="button"
            onClick={onRequestAuth}
            className="mt-3 inline-flex min-h-[44px] items-center justify-center rounded-lg bg-amber-400 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-amber-300"
          >
            Sign in / Sign up
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          {error && (
            <div role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}
          {message && (
            <div role="status" aria-live="polite" className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
              {message}
            </div>
          )}

          {submittedForWindow ? (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
              Locked in for <strong>Inn {submittedForWindow.innings}, Over {submittedForWindow.over}</strong>:{' '}
              <strong className="text-white">{submittedForWindow.bucket}</strong> ({submittedForWindow.status}).
            </div>
          ) : (
            <fieldset disabled={!isOpen || isSubmitting} className="space-y-3">
              <legend className="text-xs font-medium text-slate-300">
                {isOpen
                  ? `Pick total runs for Innings ${activeWindow.innings}, Over ${activeWindow.eligibleOver}`
                  : 'Waiting for next open over window…'}
              </legend>
              <div className="grid grid-cols-3 gap-2">
                {BUCKETS.map((b) => (
                  <label
                    key={b.value}
                    className={`flex min-h-[56px] cursor-pointer flex-col items-center justify-center rounded-xl border px-2 py-2 text-center transition focus-within:ring-2 focus-within:ring-amber-400 ${
                      selectedBucket === b.value
                        ? 'border-amber-400 bg-amber-400/20 text-white'
                        : 'border-slate-700 bg-slate-950/60 text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    <input
                      type="radio"
                      name="prediction-bucket"
                      value={b.value}
                      checked={selectedBucket === b.value}
                      onChange={() => setSelectedBucket(b.value)}
                      className="sr-only"
                    />
                    <span className="text-sm font-bold tabular-nums">{b.label}</span>
                    <span className="text-[10px] text-slate-400">{b.sub}</span>
                  </label>
                ))}
              </div>
              <button
                type="submit"
                disabled={!isOpen || isSubmitting || Boolean(submittedForWindow)}
                className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-amber-400 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSubmitting ? 'Submitting…' : 'Submit prediction'}
              </button>
            </fieldset>
          )}
        </form>
      )}

      {isAuthenticated && (
        <div className="mt-5 border-t border-slate-800/80 pt-4">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Your Predictions ({user?.name})
          </h3>
          {loadingMine && myPredictions.length === 0 ? (
            <p className="mt-2 text-xs text-slate-400">Loading…</p>
          ) : myPredictions.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500">No predictions submitted yet.</p>
          ) : (
            <ul className="krik-scroll mt-2 max-h-48 space-y-1.5 overflow-y-auto pr-1 text-xs">
              {myPredictions.slice(0, 8).map((p) => (
                <li
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2"
                >
                  <span className="text-slate-200 tabular-nums">
                    Inn {p.innings} • Ov {p.over} • <strong>{p.bucket}</strong>
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 font-medium ${
                      p.status === 'settled'
                        ? p.points === 10
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : p.points === 3
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'bg-slate-800 text-slate-300'
                        : p.status === 'void'
                          ? 'bg-rose-500/15 text-rose-300'
                          : 'bg-sky-500/15 text-sky-300'
                    }`}
                  >
                    {p.status === 'settled'
                      ? `${p.actualRuns}r (${p.actualBucket}) • +${p.points}`
                      : p.status === 'void'
                        ? 'Void (0)'
                        : 'Pending'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
