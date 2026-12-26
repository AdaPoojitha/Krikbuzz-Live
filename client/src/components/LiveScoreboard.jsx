import { RefreshIcon, SparklesIcon } from './Icons.jsx';

function formatBallBadge(ball) {
  if (ball.wicket?.isWicket) return 'W';
  if (ball.extraType === 'wide') return 'WD';
  if (ball.extraType === 'noball') return 'NB';
  return String(ball.runsOffBat);
}

function getBallBadgeClasses(ball) {
  if (ball.wicket?.isWicket) {
    return 'border-rose-500/60 bg-rose-500/20 text-rose-200';
  }
  if (ball.runsOffBat === 6) {
    return 'border-amber-400/60 bg-amber-400/20 text-amber-200';
  }
  if (ball.runsOffBat === 4) {
    return 'border-emerald-400/60 bg-emerald-400/20 text-emerald-200';
  }
  if (!ball.legal) {
    return 'border-sky-400/60 bg-sky-400/20 text-sky-200';
  }
  if (ball.runsOffBat === 0) {
    return 'border-slate-700 bg-slate-800/80 text-slate-300';
  }
  return 'border-slate-600 bg-slate-800 text-slate-100';
}

function describeBall(ball) {
  if (ball.wicket?.isWicket) {
    return `WICKET (${ball.wicket.type}) — ${ball.wicket.batterOut} out off ${ball.bowler}`;
  }
  if (ball.extraType === 'wide') {
    return `Wide ball — 1 extra from ${ball.bowler}`;
  }
  if (ball.extraType === 'noball') {
    return `No-ball — 1 extra from ${ball.bowler}`;
  }
  if (ball.runsOffBat === 6) {
    return `SIX! ${ball.batter} scores 6 off ${ball.bowler}`;
  }
  if (ball.runsOffBat === 4) {
    return `FOUR! ${ball.batter} scores 4 off ${ball.bowler}`;
  }
  if (ball.runsOffBat === 0) {
    return `Dot ball — ${ball.bowler} to ${ball.batter}`;
  }
  return `${ball.runsOffBat} run${ball.runsOffBat === 1 ? '' : 's'} — ${ball.batter} off ${ball.bowler}`;
}

function computeRequiredRunRate(match) {
  if (!match || match.innings !== 2 || match.target === null) return null;
  const remainingBalls = Math.max(0, 120 - (match.score?.legalBalls ?? 0));
  const runsNeeded = Math.max(0, match.target - (match.score?.runs ?? 0));
  if (remainingBalls === 0) return { runsNeeded, remainingBalls, rrr: null };
  return {
    runsNeeded,
    remainingBalls,
    rrr: ((runsNeeded * 6) / remainingBalls).toFixed(2),
  };
}

export default function LiveScoreboard({
  match,
  recentBalls = [],
  connectionState,
  isOnline,
  error,
  loading,
  onRetry,
}) {
  if (loading && !match) {
    return (
      <section aria-labelledby="scoreboard-heading" className="space-y-4">
        <h2 id="scoreboard-heading" className="sr-only">
          Live Match Scoreboard
        </h2>
        <div
          role="status"
          aria-live="polite"
          className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5"
        >
          <div className="h-4 w-40 animate-pulse rounded bg-slate-800" />
          <div className="mt-4 h-10 w-56 animate-pulse rounded bg-slate-800" />
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="h-20 animate-pulse rounded-xl bg-slate-800/70" />
            <div className="h-20 animate-pulse rounded-xl bg-slate-800/70" />
          </div>
          <p className="mt-4 text-xs text-slate-400">Connecting to live match centre…</p>
        </div>
      </section>
    );
  }

  if (!match && error) {
    return (
      <section
        aria-labelledby="scoreboard-heading"
        className="rounded-2xl border border-rose-500/40 bg-slate-900 p-6 text-center"
      >
        <h2 id="scoreboard-heading" className="text-base font-semibold text-white">
          Match feed unavailable
        </h2>
        <p role="alert" className="mt-2 text-sm text-rose-300">
          {error}
        </p>
        <button
          type="button"
          onClick={onRetry}
          className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400"
        >
          <RefreshIcon className="h-4 w-4" />
          Retry connection
        </button>
      </section>
    );
  }

  const strikerStat = match?.batterStats?.find((b) => b.name === match.striker);
  const nonStrikerStat = match?.batterStats?.find((b) => b.name === match.nonStriker);
  const bowlerStat = match?.bowlerStats?.find((bw) => bw.name === match.currentBowler);
  const chaseInfo = computeRequiredRunRate(match);
  const lastStrip = [...recentBalls].slice(0, 12).reverse();

  return (
    <div className="space-y-4">
      {/* Offline / interrupted banner preserves previous valid score underneath */}
      {(!isOnline || error || connectionState === 'reconnecting') && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200"
        >
          <span>
            {!isOnline
              ? 'You appear to be offline. Showing the last received score.'
              : error || 'Reconnecting to live stream — keeping last known score visible.'}
          </span>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex min-h-[32px] items-center gap-1.5 rounded-md border border-amber-400/40 bg-amber-500/10 px-2.5 py-1 font-semibold text-amber-100 hover:bg-amber-500/20"
            >
              <RefreshIcon className="h-3.5 w-3.5" />
              Retry
            </button>
          )}
        </div>
      )}

      {/* Hero Scoreboard Card */}
      <section
        aria-labelledby="scoreboard-heading"
        className="overflow-hidden rounded-2xl border border-slate-800 bg-gradient-to-br from-slate-900 via-slate-900 to-slate-950 shadow-lg shadow-black/20"
      >
        <div className="border-b border-slate-800/80 px-4 py-3 sm:px-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="scoreboard-heading" className="text-sm font-semibold text-white sm:text-base">
                {match.teams.home.name} vs {match.teams.away.name}
              </h2>
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                Simulated T20
              </span>
            </div>
            <span className="text-[11px] text-slate-400 tabular-nums">
              Cycle #{match.cycleNumber} • Inn {match.innings} • Seq #{match.lastSeq}
            </span>
          </div>
        </div>

        <div className="p-4 sm:p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-6 items-center rounded bg-slate-800 px-2 text-xs font-bold tracking-wider text-emerald-300">
                  {match.battingTeam === match.teams.home.name
                    ? match.teams.home.shortName
                    : match.teams.away.shortName}
                </span>
                <p className="truncate text-xs font-medium uppercase tracking-wide text-slate-400">
                  {match.battingTeam} Batting vs {match.bowlingTeam}
                </p>
              </div>
              <div className="mt-2 flex flex-wrap items-baseline gap-3">
                <p className="text-4xl font-extrabold tracking-tight text-white tabular-nums sm:text-5xl">
                  {match.score.runs}/{match.score.wickets}
                </p>
                <p className="text-lg font-semibold text-slate-300 tabular-nums sm:text-xl">
                  ({match.score.overs} ov)
                </p>
              </div>
              {match.innings1Summary && (
                <p className="mt-1.5 text-xs text-slate-400 tabular-nums">
                  1st Inn: <strong className="text-slate-200">{match.innings1Summary.team}</strong>{' '}
                  {match.innings1Summary.runs}/{match.innings1Summary.wickets} ({match.innings1Summary.overs} ov)
                </p>
              )}
              {match.result && match.cycleNumber > 1 && (
                <p className="mt-1.5 inline-flex rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-xs text-amber-200">
                  {match.result}
                </p>
              )}
            </div>

            <div className="flex flex-wrap gap-3 sm:flex-col sm:items-end sm:gap-2">
              <div className="rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 sm:text-right">
                <p className="text-[11px] uppercase tracking-wide text-slate-400">CRR</p>
                <p className="text-xl font-bold text-emerald-300 tabular-nums">
                  {match.score.runRate.toFixed(2)}
                </p>
              </div>
              {chaseInfo && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 sm:text-right">
                  <p className="text-[11px] text-amber-200 tabular-nums">
                    Target <strong>{match.target}</strong> • Need <strong>{chaseInfo.runsNeeded}</strong> in {chaseInfo.remainingBalls}b
                  </p>
                  {chaseInfo.rrr !== null && (
                    <p className="text-xs font-semibold text-amber-300 tabular-nums">
                      RRR {chaseInfo.rrr}
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Batters & Bowler */}
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-800/90 bg-slate-950/50 p-3.5">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Batters
              </h3>
              <ul className="mt-2 space-y-2 text-sm">
                <li className="flex items-center justify-between gap-2 text-white">
                  <span className="truncate font-semibold">
                    {match.striker} <span className="text-emerald-400">*</span>
                  </span>
                  <span className="shrink-0 font-semibold tabular-nums text-emerald-200">
                    {strikerStat ? `${strikerStat.runs} (${strikerStat.balls})` : '0 (0)'}
                  </span>
                </li>
                <li className="flex items-center justify-between gap-2 text-slate-300">
                  <span className="truncate">{match.nonStriker}</span>
                  <span className="shrink-0 tabular-nums">
                    {nonStrikerStat ? `${nonStrikerStat.runs} (${nonStrikerStat.balls})` : '0 (0)'}
                  </span>
                </li>
              </ul>
            </div>

            <div className="rounded-xl border border-slate-800/90 bg-slate-950/50 p-3.5">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Bowler
              </h3>
              <div className="mt-2 flex items-center justify-between gap-2 text-sm text-white">
                <span className="truncate font-semibold">{match.currentBowler}</span>
                <span className="shrink-0 font-semibold tabular-nums text-slate-200">
                  {bowlerStat
                    ? `${bowlerStat.wickets}-${bowlerStat.runs} (${bowlerStat.overs})`
                    : '0-0 (0.0)'}
                </span>
              </div>
              <p className="mt-2 text-xs text-slate-400 tabular-nums">
                Current over: <strong className="text-slate-200">{match.currentOverRuns}</strong> run{match.currentOverRuns === 1 ? '' : 's'}
              </p>
            </div>
          </div>

          {/* Compact Recent Balls Strip */}
          {lastStrip.length > 0 && (
            <div className="mt-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Recent Balls
              </p>
              <div className="krik-scroll mt-2 flex gap-2 overflow-x-auto pb-1">
                {lastStrip.map((ball) => (
                  <span
                    key={ball.seq}
                    title={`Ov ${ball.over}.${ball.delivery}: ${describeBall(ball)}`}
                    className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-xs font-bold tabular-nums ${getBallBadgeClasses(ball)}`}
                  >
                    {formatBallBadge(ball)}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* AI Ball-by-Ball Commentary Feed */}
      <section
        aria-labelledby="commentary-heading"
        className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4 shadow-sm sm:p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <SparklesIcon className="h-4 w-4 text-purple-400" />
            <h2 id="commentary-heading" className="text-sm font-semibold text-white sm:text-base">
              Ball-by-Ball Commentary
            </h2>
          </div>
          <span className="text-xs text-slate-400">
            Last {recentBalls.length} deliveries
          </span>
        </div>

        {recentBalls.length === 0 ? (
          <p className="mt-3 rounded-xl border border-slate-800 bg-slate-950/50 px-4 py-4 text-sm text-slate-400">
            Waiting for the next simulated delivery…
          </p>
        ) : (
          <ul className="krik-scroll mt-4 max-h-[30rem] space-y-2.5 overflow-y-auto pr-1">
            {recentBalls.map((ball) => (
              <li
                key={ball.seq}
                className="flex items-start gap-3 rounded-xl border border-slate-800/80 bg-slate-950/50 p-3"
              >
                <span
                  className={`mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-xs font-bold tabular-nums ${getBallBadgeClasses(ball)}`}
                >
                  {formatBallBadge(ball)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <p className="text-sm font-medium text-slate-100">{describeBall(ball)}</p>
                    <span className="shrink-0 text-[11px] font-medium text-slate-400 tabular-nums">
                      Inn {ball.innings} • {ball.over}.{ball.delivery}
                    </span>
                  </div>
                  <div className="mt-1.5 min-h-[1.25rem] text-xs leading-relaxed">
                    {ball.commentary ? (
                      <p className="flex flex-wrap items-start gap-1.5 text-slate-300">
                        <span className="mt-0.5 shrink-0 rounded border border-purple-500/40 bg-purple-500/15 px-1.5 py-0.2 text-[10px] font-semibold uppercase tracking-wide text-purple-300">
                          AI
                        </span>
                        <span>{ball.commentary}</span>
                      </p>
                    ) : ball.commentaryStatus === 'failed' ? (
                      <p className="text-amber-300/80">AI commentary retrying…</p>
                    ) : (
                      <p className="text-slate-500">AI commentary pending…</p>
                    )}
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500 tabular-nums">
                    Score {ball.scoreAfter.runs}/{ball.scoreAfter.wickets} ({ball.scoreAfter.overs} ov) • Seq #{ball.seq}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
