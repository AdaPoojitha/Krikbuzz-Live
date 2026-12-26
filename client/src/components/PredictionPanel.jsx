import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';

const BUCKETS = [
  { value: '0-5', label: '0–5 runs' },
  { value: '6-10', label: '6–10 runs' },
  { value: '11+', label: '11+ runs' },
];

export default function PredictionPanel({ matchId = 'demo', predictionWindow, leaderboard }) {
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
  }, [fetchMyPredictions, predictionWindow?.cycleId, predictionWindow?.innings, predictionWindow?.eligibleOver, leaderboard]);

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
        `Saved prediction "${data.prediction.bucket}" for Innings ${data.prediction.innings}, Over ${data.prediction.over}.`
      );
      setMyPredictions((prev) => [data.prediction, ...prev.filter((p) => p.id !== data.prediction.id)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error submitting prediction.');
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section
      aria-labelledby="prediction-heading"
      className="rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="prediction-heading" className="text-base font-semibold text-white">
            Over Prediction
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            Exact bucket: <strong className="text-emerald-300">10 pts</strong> • Adjacent: <strong className="text-amber-300">3 pts</strong> • Miss: 0 pts (includes extras).
          </p>
        </div>
        <span
          className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${
            isOpen
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
          }`}
        >
          {isOpen ? `Open: Inn ${activeWindow.innings}, Over ${activeWindow.eligibleOver}` : 'Locked'}
        </span>
      </div>

      {!isAuthenticated ? (
        <p className="mt-4 rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3 text-sm text-slate-300">
          Sign in below to predict runs for the upcoming over and join the live leaderboard.
        </p>
      ) : (
        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {error && (
            <div role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
              {error}
            </div>
          )}
          {message && (
            <div role="status" aria-live="polite" className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300">
              {message}
            </div>
          )}

          {submittedForWindow ? (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-4 py-3 text-sm text-emerald-200">
              Submitted for <strong>Innings {submittedForWindow.innings}, Over {submittedForWindow.over}</strong>: <strong className="text-white">{submittedForWindow.bucket}</strong> ({submittedForWindow.status}).
            </div>
          ) : (
            <fieldset disabled={!isOpen || isSubmitting} className="space-y-3">
              <legend className="text-xs font-medium uppercase tracking-wide text-slate-400">
                {isOpen
                  ? `Predict runs for Innings ${activeWindow.innings}, Over ${activeWindow.eligibleOver} (locks on 1st delivery)`
                  : 'No upcoming over open right now'}
              </legend>
              <div className="grid grid-cols-3 gap-2">
                {BUCKETS.map((b) => (
                  <label
                    key={b.value}
                    className={`flex cursor-pointer items-center justify-center rounded-xl border px-3 py-2.5 text-sm font-semibold transition focus-within:ring-2 focus-within:ring-emerald-400 ${
                      selectedBucket === b.value
                        ? 'border-emerald-400 bg-emerald-500/20 text-white'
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
                    {b.label}
                  </label>
                ))}
              </div>
              <button
                type="submit"
                disabled={!isOpen || isSubmitting || Boolean(submittedForWindow)}
                className="inline-flex w-full items-center justify-center rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
              >
                {isSubmitting ? 'Submitting…' : 'Submit prediction'}
              </button>
            </fieldset>
          )}
        </form>
      )}

      {isAuthenticated && (
        <div className="mt-5">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
            Your Recent Predictions ({user?.name})
          </h3>
          {loadingMine && myPredictions.length === 0 ? (
            <p className="mt-2 text-xs text-slate-400">Loading predictions…</p>
          ) : myPredictions.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500">No predictions submitted yet.</p>
          ) : (
            <ul className="mt-2 max-h-48 space-y-1.5 overflow-y-auto pr-1 text-xs">
              {myPredictions.slice(0, 8).map((p) => (
                <li
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2"
                >
                  <span className="text-slate-200 tabular-nums">
                    Inn {p.innings} • Ov {p.over} • Pick: <strong>{p.bucket}</strong>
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
                      ? `${p.actualRuns} runs (${p.actualBucket}) • +${p.points} pts`
                      : p.status === 'void'
                        ? 'Void (0 pts)'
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
