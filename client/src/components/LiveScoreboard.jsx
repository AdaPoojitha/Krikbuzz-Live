function formatBallBadge(ball) {
  if (ball.wicket?.isWicket) return 'W';
  if (ball.extraType === 'wide') return 'WD';
  if (ball.extraType === 'noball') return 'NB';
  return String(ball.runsOffBat);
}

function getBallBadgeClasses(ball) {
  if (ball.wicket?.isWicket) {
    return 'border-rose-500/50 bg-rose-500/15 text-rose-300';
  }
  if (ball.runsOffBat === 6) {
    return 'border-amber-400/50 bg-amber-400/15 text-amber-200';
  }
  if (ball.runsOffBat === 4) {
    return 'border-emerald-400/50 bg-emerald-400/15 text-emerald-200';
  }
  if (!ball.legal) {
    return 'border-sky-400/50 bg-sky-400/15 text-sky-200';
  }
  return 'border-slate-700 bg-slate-800/80 text-slate-200';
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
    return `SIX! ${ball.batter} launches ${ball.bowler} over the rope`;
  }
  if (ball.runsOffBat === 4) {
    return `FOUR! ${ball.batter} finds the boundary off ${ball.bowler}`;
  }
  if (ball.runsOffBat === 0) {
    return `Dot ball — ${ball.bowler} to ${ball.batter}`;
  }
  return `${ball.runsOffBat} run${ball.runsOffBat === 1 ? '' : 's'} — ${ball.batter} off ${ball.bowler}`;
}

const CONNECTION_BADGE = {
  connecting: { label: 'Connecting…', cls: 'border-slate-600 bg-slate-800 text-slate-200' },
  live: { label: 'WebSocket Live', cls: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300' },
  reconnecting: { label: 'Reconnecting…', cls: 'border-amber-500/40 bg-amber-500/10 text-amber-300' },
  disconnected: { label: 'Disconnected', cls: 'border-rose-500/40 bg-rose-500/10 text-rose-300' },
};

export default function LiveScoreboard({ match, recentBalls, connectionState, error, loading }) {
  const badge = CONNECTION_BADGE[connectionState] || CONNECTION_BADGE.disconnected;

  if (loading && !match) {
    return (
      <section
        aria-labelledby="scoreboard-heading"
        className="rounded-2xl border border-slate-800 bg-slate-900 p-5"
      >
        <h2 id="scoreboard-heading" className="text-base font-semibold text-white">
          Live Match Scoreboard
        </h2>
        <p role="status" aria-live="polite" className="mt-3 text-sm text-slate-300">
          Loading simulated demo match and opening WebSocket...
        </p>
      </section>
    );
  }

  const strikerStat = match?.batterStats?.find((b) => b.name === match.striker);
  const nonStrikerStat = match?.batterStats?.find((b) => b.name === match.nonStriker);
  const bowlerStat = match?.bowlerStats?.find((bw) => bw.name === match.currentBowler);

  return (
    <section
      aria-labelledby="scoreboard-heading"
      className="rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="scoreboard-heading" className="text-base font-semibold text-white">
              {match ? `${match.teams.home.name} vs ${match.teams.away.name}` : 'Live Match'}
            </h2>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-800/80 px-2.5 py-0.5 text-xs font-medium text-slate-200">
              Simulated T20 Demo
            </span>
          </div>
          {match && (
            <p className="mt-1 text-xs text-slate-400">
              Match ID: <code className="text-slate-200">{match.matchId}</code> • Cycle #{match.cycleNumber} • Innings {match.innings} • Seq #{match.lastSeq}
            </p>
          )}
        </div>

        {/* Announces connection state changes cleanly without flooding screen readers on every ball */}
        <span
          role="status"
          aria-live="polite"
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${badge.cls}`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              connectionState === 'live'
                ? 'bg-emerald-400'
                : connectionState === 'reconnecting'
                  ? 'bg-amber-400'
                  : connectionState === 'connecting'
                    ? 'bg-slate-400'
                    : 'bg-rose-400'
            }`}
            aria-hidden="true"
          />
          {badge.label}
        </span>
      </div>

      {error && (
        <div
          role="alert"
          className="mt-4 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-300"
        >
          {error}
        </div>
      )}

      {match && (
        <div className="mt-4 space-y-4">
          <div className="grid gap-4 rounded-xl border border-slate-800 bg-slate-950/70 p-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <p className="text-xs uppercase tracking-wide text-slate-400">
                {match.battingTeam} Batting (vs {match.bowlingTeam})
              </p>
              <div className="mt-1 flex flex-wrap items-baseline gap-3">
                <span className="text-3xl font-bold tracking-tight text-white tabular-nums">
                  {match.score.runs}/{match.score.wickets}
                </span>
                <span className="text-lg font-medium text-slate-300 tabular-nums">
                  ({match.score.overs} ov)
                </span>
              </div>
              {match.innings1Summary && (
                <p className="mt-1 text-xs text-slate-400">
                  1st Inn: {match.innings1Summary.team} {match.innings1Summary.runs}/{match.innings1Summary.wickets} ({match.innings1Summary.overs} ov)
                </p>
              )}
              {match.result && match.cycleNumber > 1 && (
                <p className="mt-1 text-xs text-amber-300">{match.result}</p>
              )}
            </div>

            <div className="flex flex-col justify-center gap-1 sm:items-end">
              <p className="text-xs text-slate-400">Run Rate</p>
              <p className="text-xl font-semibold text-emerald-300 tabular-nums">
                {match.score.runRate.toFixed(2)}
              </p>
              {match.target !== null && (
                <p className="text-xs text-amber-300 tabular-nums">
                  Target: {match.target} (Need {Math.max(0, match.target - match.score.runs)})
                </p>
              )}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-3">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                Batters
              </h3>
              <ul className="mt-2 space-y-1.5 text-sm">
                <li className="flex items-center justify-between text-white">
                  <span>{match.striker} *</span>
                  <span className="tabular-nums text-slate-200">
                    {strikerStat ? `${strikerStat.runs} (${strikerStat.balls})` : '0 (0)'}
                  </span>
                </li>
                <li className="flex items-center justify-between text-slate-300">
                  <span>{match.nonStriker}</span>
                  <span className="tabular-nums">
                    {nonStrikerStat ? `${nonStrikerStat.runs} (${nonStrikerStat.balls})` : '0 (0)'}
                  </span>
                </li>
              </ul>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-3">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                Current Bowler
              </h3>
              <div className="mt-2 flex items-center justify-between text-sm text-white">
                <span>{match.currentBowler}</span>
                <span className="tabular-nums text-slate-200">
                  {bowlerStat
                    ? `${bowlerStat.wickets}-${bowlerStat.runs} (${bowlerStat.overs})`
                    : '0-0 (0.0)'}
                </span>
              </div>
              <p className="mt-1.5 text-xs text-slate-400 tabular-nums">
                This over: {match.currentOverRuns} run{match.currentOverRuns === 1 ? '' : 's'}
              </p>
            </div>
          </div>

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
              Recent Balls
            </h3>
            {recentBalls.length === 0 ? (
              <p className="mt-2 rounded-lg border border-slate-800 bg-slate-950/40 px-3 py-2 text-sm text-slate-400">
                Waiting for the next live delivery...
              </p>
            ) : (
              <ul className="mt-2 max-h-72 space-y-2 overflow-y-auto pr-1">
                {recentBalls.map((ball) => (
                  <li
                    key={ball.seq}
                    className="flex items-center gap-3 rounded-lg border border-slate-800/80 bg-slate-950/40 px-3 py-2 text-sm"
                  >
                    <span
                      className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-xs font-bold ${getBallBadgeClasses(ball)}`}
                    >
                      {formatBallBadge(ball)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-slate-200">{describeBall(ball)}</p>
                      <p className="mt-0.5 text-xs text-slate-400">
                        {ball.commentary ? (
                          <span className="inline-flex flex-wrap items-center gap-1.5 text-slate-300">
                            <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-indigo-300">
                              AI
                            </span>
                            <span>{ball.commentary}</span>
                          </span>
                        ) : ball.commentaryStatus === 'failed' ? (
                          <span className="text-amber-300/80">AI commentary retrying…</span>
                        ) : (
                          <span className="text-slate-500">AI commentary pending…</span>
                        )}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                        Inn {ball.innings} • Ov {ball.over}.{ball.delivery} • #{ball.seq} • {ball.scoreAfter.runs}/{ball.scoreAfter.wickets}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
