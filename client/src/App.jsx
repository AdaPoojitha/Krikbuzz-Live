import { useEffect, useState } from 'react';
import { useMatchSocket } from './hooks/useMatchSocket.js';
import AuthPanel from './components/AuthPanel.jsx';
import LiveScoreboard from './components/LiveScoreboard.jsx';
import PredictionPanel from './components/PredictionPanel.jsx';
import LeaderboardPanel from './components/LeaderboardPanel.jsx';
import FanChat from './components/FanChat.jsx';
import AskMatchPanel from './components/AskMatchPanel.jsx';

const PLANNED_MODULES = [
  { name: 'Auth & Roles (M1)', phase: 'Phase 2', status: 'Implemented' },
  { name: 'Ball Simulator & Live Feed (M2)', phase: 'Phase 3', status: 'Implemented' },
  { name: 'WebSocket Fan-Out & Catch-Up (M3)', phase: 'Phase 4', status: 'Implemented' },
  { name: 'Over Predictions & Leaderboard (M4)', phase: 'Phase 5', status: 'Implemented' },
  { name: 'Fan Chat & AI Moderation (M5)', phase: 'Phase 6', status: 'Implemented' },
  { name: 'AI Commentary & Ask the Match (M6)', phase: 'Phase 7', status: 'Implemented' },
];

export default function App() {
  const live = useMatchSocket('demo');
  const [health, setHealth] = useState({ state: 'loading', payload: null, error: null });

  async function checkHealth() {
    setHealth({ state: 'loading', payload: null, error: null });
    try {
      const response = await fetch('/api/health', {
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const data = await response.json();
      setHealth({ state: 'ok', payload: data, error: null });
    } catch (err) {
      setHealth({
        state: 'error',
        payload: null,
        error: err instanceof Error ? err.message : 'Unable to reach API server',
      });
    }
  }

  useEffect(() => {
    checkHealth();
  }, []);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/80">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-4">
          <div className="flex items-center gap-3">
            <span
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-500 text-sm font-bold text-slate-950"
              aria-hidden="true"
            >
              KL
            </span>
            <div>
              <h1 className="text-lg font-semibold tracking-tight text-white">Krikbuzz Live</h1>
              <p className="text-xs text-slate-400">Real-time cricket match centre</p>
            </div>
          </div>
          <span className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300">
            Phase 7 AI Complete
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-6 px-4 py-8">
        <LiveScoreboard
          match={live.match}
          recentBalls={live.recentBalls}
          connectionState={live.connectionState}
          error={live.error}
          loading={live.loading}
        />

        <div className="grid gap-6 md:grid-cols-2">
          <PredictionPanel
            matchId="demo"
            predictionWindow={live.predictionWindow}
            leaderboard={live.leaderboard}
          />
          <LeaderboardPanel
            leaderboard={live.leaderboard}
            loading={live.leaderboardLoading}
            error={live.leaderboardError}
          />
        </div>

        <AskMatchPanel matchId="demo" />

        <FanChat
          matchId="demo"
          messages={live.chatMessages}
          loading={live.chatLoading}
          loadError={live.chatError}
        />

        <AuthPanel />

        <section
          aria-labelledby="health-heading"
          className="rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-sm"
        >
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 id="health-heading" className="text-base font-semibold text-white">
                API Health Check
              </h2>
              <p className="mt-1 text-sm text-slate-400">
                Verifies same-origin <code className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">GET /api/health</code> connectivity.
              </p>
            </div>
            <button
              type="button"
              onClick={checkHealth}
              disabled={health.state === 'loading'}
              className="inline-flex items-center justify-center rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {health.state === 'loading' ? 'Checking...' : 'Re-check API'}
            </button>
          </div>

          <div
            role="status"
            aria-live="polite"
            className="mt-4 rounded-xl border border-slate-800 bg-slate-950/70 p-4 text-sm"
          >
            {health.state === 'loading' && (
              <p className="text-slate-300">Contacting backend server...</p>
            )}
            {health.state === 'ok' && (
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <p className="font-medium text-emerald-400">Backend reachable — status ok</p>
                <pre className="rounded bg-slate-900 px-3 py-1 text-xs text-slate-200">
                  {JSON.stringify(health.payload)}
                </pre>
              </div>
            )}
            {health.state === 'error' && (
              <p className="text-rose-400">
                Health check failed: {health.error}. Ensure the Express server is running on port 5000.
              </p>
            )}
          </div>
        </section>

        <section aria-labelledby="roadmap-heading" className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
          <h2 id="roadmap-heading" className="text-base font-semibold text-white">
            Module Progress
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            All core modules (M1–M6) are implemented: Auth, Simulator, WebSockets, Predictions/Leaderboard, AI-Moderated Chat, AI Commentary &amp; Ask the Match.
          </p>
          <ul className="mt-4 grid gap-3 sm:grid-cols-2">
            {PLANNED_MODULES.map((mod) => (
              <li
                key={mod.name}
                className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/50 px-4 py-3"
              >
                <div>
                  <p className="text-sm font-medium text-slate-200">{mod.name}</p>
                  <p className="text-xs text-slate-500">{mod.phase}</p>
                </div>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs ${
                    mod.status === 'Implemented'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  {mod.status}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </main>
    </div>
  );
}
