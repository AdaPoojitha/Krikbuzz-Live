import { useEffect, useState } from 'react';
import { useMatchSocket } from './hooks/useMatchSocket.js';
import { useAuth } from './context/AuthContext.jsx';
import AuthPanel from './components/AuthPanel.jsx';
import LiveScoreboard from './components/LiveScoreboard.jsx';
import PredictionPanel from './components/PredictionPanel.jsx';
import LeaderboardPanel from './components/LeaderboardPanel.jsx';
import FanChat from './components/FanChat.jsx';
import AskMatchPanel from './components/AskMatchPanel.jsx';
import {
  LiveIcon,
  TargetIcon,
  TrophyIcon,
  ChatIcon,
  SparklesIcon,
  UserIcon,
  CloseIcon,
} from './components/Icons.jsx';

const MOBILE_TABS = [
  { id: 'live', label: 'Live', Icon: LiveIcon },
  { id: 'predict', label: 'Predict', Icon: TargetIcon },
  { id: 'ranks', label: 'Ranks', Icon: TrophyIcon },
  { id: 'chat', label: 'Chat', Icon: ChatIcon },
  { id: 'ask', label: 'Ask AI', Icon: SparklesIcon },
];

const DESKTOP_TABS = [
  { id: 'predict', label: 'Predict', Icon: TargetIcon },
  { id: 'ranks', label: 'Leaderboard', Icon: TrophyIcon },
  { id: 'chat', label: 'Fan Chat', Icon: ChatIcon },
  { id: 'ask', label: 'Ask AI', Icon: SparklesIcon },
];

const CONN_STYLE = {
  connecting: { label: 'Connecting', dot: 'bg-slate-400', cls: 'border-slate-700 bg-slate-800/80 text-slate-200' },
  live: { label: 'Live', dot: 'bg-emerald-400', cls: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300' },
  reconnecting: { label: 'Reconnecting', dot: 'bg-amber-400', cls: 'border-amber-500/40 bg-amber-500/10 text-amber-300' },
  disconnected: { label: 'Offline', dot: 'bg-rose-400', cls: 'border-rose-500/40 bg-rose-500/10 text-rose-300' },
};

export default function App() {
  const live = useMatchSocket('demo');
  const { user, isAuthenticated, logout } = useAuth();
  const [mobileTab, setMobileTab] = useState('live');
  const [desktopTab, setDesktopTab] = useState('predict');
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const connBadge = CONN_STYLE[live.connectionState] || CONN_STYLE.disconnected;

  // Close auth modal cleanly on Escape key.
  useEffect(() => {
    if (!authModalOpen) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setAuthModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [authModalOpen]);

  const openAuth = () => setAuthModalOpen(true);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-emerald-500 focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-slate-950"
      >
        Skip to match centre
      </a>

      {/* Sticky Top Header */}
      <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-3 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-emerald-600 text-sm font-black text-slate-950 shadow-sm"
              aria-hidden="true"
            >
              KL
            </span>
            <div className="min-w-0">
              <h1 className="truncate text-base font-bold tracking-tight text-white sm:text-lg">
                Krikbuzz Live
              </h1>
              <p className="hidden text-[11px] text-slate-400 sm:block">
                Real-time simulated cricket match centre
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {/* Restrained aria-live region announcing connection changes only */}
            <span
              role="status"
              aria-live="polite"
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${connBadge.cls}`}
            >
              <span className={`h-2 w-2 rounded-full ${connBadge.dot}`} aria-hidden="true" />
              <span>{connBadge.label}</span>
            </span>

            {isAuthenticated && user ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={openAuth}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-slate-700 bg-slate-900 px-3 py-1 text-xs font-medium text-slate-200 hover:bg-slate-800"
                >
                  <UserIcon className="h-3.5 w-3.5 text-emerald-400" />
                  <span className="max-w-[90px] truncate">{user.name}</span>
                </button>
                <button
                  type="button"
                  onClick={logout}
                  className="hidden min-h-[38px] items-center rounded-full border border-slate-700 bg-slate-900 px-3 py-1 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white sm:inline-flex"
                >
                  Log out
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={openAuth}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-emerald-500 px-3.5 py-1 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400"
              >
                <UserIcon className="h-3.5 w-3.5" />
                <span>Sign in</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main id="main-content" className="mx-auto max-w-7xl px-3 pb-24 pt-4 sm:px-6 lg:pb-10 lg:pt-6">
        {/* Desktop 2-column match centre */}
        <div className="hidden lg:grid lg:grid-cols-12 lg:items-start lg:gap-6">
          <div className="lg:col-span-7">
            <LiveScoreboard
              match={live.match}
              recentBalls={live.recentBalls}
              connectionState={live.connectionState}
              isOnline={live.isOnline}
              error={live.error}
              loading={live.loading}
              onRetry={live.retryConnection}
            />
          </div>

          <aside aria-label="Interactive match panels" className="sticky top-20 space-y-4 lg:col-span-5">
            <div
              role="tablist"
              aria-label="Match centre tools"
              className="grid grid-cols-4 gap-1 rounded-xl border border-slate-800 bg-slate-900/90 p-1"
            >
              {DESKTOP_TABS.map(({ id, label, Icon }) => {
                const active = desktopTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setDesktopTab(id)}
                    className={`flex min-h-[42px] flex-col items-center justify-center gap-0.5 rounded-lg px-2 py-1.5 text-[11px] font-semibold transition ${
                      active
                        ? id === 'ask'
                          ? 'bg-purple-500/20 text-purple-200 ring-1 ring-purple-500/40'
                          : id === 'predict' || id === 'ranks'
                            ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-500/40'
                            : 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-500/40'
                        : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>

            {desktopTab === 'predict' && (
              <PredictionPanel
                matchId="demo"
                predictionWindow={live.predictionWindow}
                leaderboard={live.leaderboard}
                onRequestAuth={openAuth}
              />
            )}
            {desktopTab === 'ranks' && (
              <LeaderboardPanel
                leaderboard={live.leaderboard}
                loading={live.leaderboardLoading}
                error={live.leaderboardError}
              />
            )}
            {desktopTab === 'chat' && (
              <FanChat
                matchId="demo"
                messages={live.chatMessages}
                loading={live.chatLoading}
                loadError={live.chatError}
                onRequestAuth={openAuth}
              />
            )}
            {desktopTab === 'ask' && <AskMatchPanel matchId="demo" />}
          </aside>
        </div>

        {/* Mobile single-column tabbed experience (Scoreboard first!) */}
        <div className="space-y-4 lg:hidden">
          {mobileTab === 'live' && (
            <LiveScoreboard
              match={live.match}
              recentBalls={live.recentBalls}
              connectionState={live.connectionState}
              isOnline={live.isOnline}
              error={live.error}
              loading={live.loading}
              onRetry={live.retryConnection}
            />
          )}
          {mobileTab === 'predict' && (
            <PredictionPanel
              matchId="demo"
              predictionWindow={live.predictionWindow}
              leaderboard={live.leaderboard}
              onRequestAuth={openAuth}
            />
          )}
          {mobileTab === 'ranks' && (
            <LeaderboardPanel
              leaderboard={live.leaderboard}
              loading={live.leaderboardLoading}
              error={live.leaderboardError}
            />
          )}
          {mobileTab === 'chat' && (
            <FanChat
              matchId="demo"
              messages={live.chatMessages}
              loading={live.chatLoading}
              loadError={live.chatError}
              onRequestAuth={openAuth}
            />
          )}
          {mobileTab === 'ask' && <AskMatchPanel matchId="demo" />}
        </div>
      </main>

      {/* Mobile Sticky Bottom Navigation */}
      <nav
        aria-label="Mobile match navigation"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-800 bg-slate-950/95 backdrop-blur lg:hidden"
      >
        <div className="mx-auto grid max-w-lg grid-cols-5 px-1 py-1">
          {MOBILE_TABS.map(({ id, label, Icon }) => {
            const active = mobileTab === id;
            return (
              <button
                key={id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setMobileTab(id)}
                className={`flex min-h-[52px] flex-col items-center justify-center gap-0.5 rounded-lg text-[10px] font-semibold transition ${
                  active ? 'text-emerald-400' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-5 w-5" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Compact Footer */}
      <footer className="hidden border-t border-slate-900 px-6 py-4 text-center text-xs text-slate-500 lg:block">
        Krikbuzz Live • Simulated T20 demo match (<code className="text-slate-400">demo</code>) • All scores and stats come from persistent backend storage.
      </footer>

      {/* Accessible Auth Modal */}
      {authModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="auth-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setAuthModalOpen(false);
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 id="auth-modal-title" className="text-base font-semibold text-white">
                {isAuthenticated ? 'Your Account' : 'Fan Account'}
              </h2>
              <button
                type="button"
                onClick={() => setAuthModalOpen(false)}
                aria-label="Close account dialog"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <CloseIcon className="h-5 w-5" />
              </button>
            </div>
            <AuthPanel onSuccess={() => setAuthModalOpen(false)} />
          </div>
        </div>
      )}
    </div>
  );
}
