import { useEffect, useRef, useState } from 'react';

const POLL_INTERVAL_MS = 2000;
const RECENT_BALLS_LIMIT = 24;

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

export default function LiveScoreboard() {
  const [match, setMatch] = useState(null);
  const [recentBalls, setRecentBalls] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const lastSeqRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    let timerId = null;

    async function pollMatch() {
      try {
        const matchRes = await fetch('/api/matches', {
          headers: { Accept: 'application/json' },
        });
        if (!matchRes.ok) {
          throw new Error(`Matches API returned HTTP ${matchRes.status}`);
        }
        const matchData = await matchRes.json();
        const demo = (matchData.matches || []).find((m) => m.matchId === 'demo');
        if (!demo) {
          throw new Error('Demo match is not available yet.');
        }

        // Incremental REST catch-up (Phase 4 replaces polling with WebSockets).
        let fetchSince = lastSeqRef.current;
        if (fetchSince === 0 && demo.lastSeq > RECENT_BALLS_LIMIT) {
          fetchSince = demo.lastSeq - RECENT_BALLS_LIMIT;
        }

        const ballsRes = await fetch(`/api/matches/demo/balls?since=${fetchSince}`, {
          headers: { Accept: 'application/json' },
        });
        if (!ballsRes.ok) {
          throw new Error(`Balls API returned HTTP ${ballsRes.status}`);
        }
        const ballsData = await ballsRes.json();
        const newBalls = Array.isArray(ballsData.balls) ? ballsData.balls : [];

        if (!cancelled) {
          setMatch(demo);
          setError('');
          setLoading(false);

          if (newBalls.length > 0) {
            const latestSeq = newBalls[newBalls.length - 1].seq;
            lastSeqRef.current = Math.max(lastSeqRef.current, latestSeq);
            setRecentBalls((prev) => {
              const seen = new Set(prev.map((b) => b.seq));
              const merged = [...prev];
              for (const ball of newBalls) {
                if (!seen.has(ball.seq)) {
                  merged.push(ball);
                }
              }
              merged.sort((a, b) => b.seq - a.seq);
              return merged.slice(0, RECENT_BALLS_LIMIT);
            });
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load match data');
          setLoading(false);
        }
      } finally {
        if (!cancelled) {
          timerId = setTimeout(pollMatch, POLL_INTERVAL_MS);
        }
      }
    }

    pollMatch();

    return () => {
      cancelled = true;
      if (timerId) clearTimeout(timerId);
    };
  }, []);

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
          Loading simulated demo match...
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
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
              Simulated T20 Demo
            </span>
          </div>
          {match && (
            <p className="mt-1 text-xs text-slate-400">
              Match ID: <code className="text-slate-200">{match.matchId}</code> • Cycle #{match.cycleNumber} • Innings {match.innings} • Seq #{match.lastSeq}
            </p>
          )}
        </div>
        <span className="rounded-md bg-slate-800 px-2 py-1 text-xs text-slate-300">
          REST polling (2s)
        </span>
      </div>

      {error && (
        <div
          role="alert"
          className="mt-4 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-300"
        >
          Scoreboard update failed: {error}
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
                Waiting for the first simulated delivery...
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
                      <p className="text-xs text-slate-500 tabular-nums">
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
