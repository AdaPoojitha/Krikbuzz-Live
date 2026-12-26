import { useAuth } from '../context/AuthContext.jsx';
import { TrophyIcon } from './Icons.jsx';

function rankBadgeClass(rank) {
  if (rank === 1) return 'bg-amber-400/20 text-amber-300 border-amber-400/40';
  if (rank === 2) return 'bg-slate-300/15 text-slate-200 border-slate-400/40';
  if (rank === 3) return 'bg-orange-400/15 text-orange-300 border-orange-400/40';
  return 'bg-slate-800/80 text-slate-300 border-slate-700';
}

export default function LeaderboardPanel({ leaderboard = [], loading, error }) {
  const { user } = useAuth();

  return (
    <section
      aria-labelledby="leaderboard-heading"
      className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4 shadow-sm sm:p-5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <TrophyIcon className="h-4 w-4 text-amber-400" />
          <h2 id="leaderboard-heading" className="text-sm font-semibold text-white sm:text-base">
            Live Leaderboard
          </h2>
        </div>
        <span className="rounded-full border border-slate-700 bg-slate-800/80 px-2.5 py-0.5 text-[11px] text-slate-300">
          Cumulative
        </span>
      </div>

      {loading && leaderboard.length === 0 ? (
        <div role="status" className="mt-4 space-y-2">
          <div className="h-9 animate-pulse rounded-lg bg-slate-800/70" />
          <div className="h-9 animate-pulse rounded-lg bg-slate-800/70" />
          <div className="h-9 animate-pulse rounded-lg bg-slate-800/70" />
        </div>
      ) : error ? (
        <p role="alert" className="mt-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
          Failed to load leaderboard: {error}
        </p>
      ) : leaderboard.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-slate-700 bg-slate-950/40 px-4 py-6 text-center">
          <p className="text-sm font-medium text-slate-300">No rankings yet</p>
          <p className="mt-1 text-xs text-slate-500">
            Predict an upcoming over to earn points and claim #1 once settled.
          </p>
        </div>
      ) : (
        <div className="krik-scroll mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                <th scope="col" className="pb-2 pr-2">Rank</th>
                <th scope="col" className="pb-2 pr-2">Fan</th>
                <th scope="col" className="pb-2 pr-2 text-right">Pts</th>
                <th scope="col" className="pb-2 pr-2 text-right">Exact</th>
                <th scope="col" className="pb-2 text-right">Settled</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {leaderboard.map((row) => {
                const isSelf = user && row.userId === user.id;
                return (
                  <tr
                    key={row.userId}
                    className={isSelf ? 'bg-emerald-500/10 text-white' : 'text-slate-200'}
                  >
                    <td className="py-2.5 pr-2">
                      <span
                        className={`inline-flex h-6 min-w-[2rem] items-center justify-center rounded-md border px-1 text-xs font-bold tabular-nums ${rankBadgeClass(row.rank)}`}
                      >
                        #{row.rank}
                      </span>
                    </td>
                    <td className="max-w-[140px] truncate py-2.5 pr-2 font-medium">
                      {row.name}
                      {isSelf && (
                        <span className="ml-1.5 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                          You
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 pr-2 text-right font-bold tabular-nums text-amber-300">
                      {row.points}
                    </td>
                    <td className="py-2.5 pr-2 text-right tabular-nums text-slate-300">
                      {row.correctPredictions}
                    </td>
                    <td className="py-2.5 text-right tabular-nums text-slate-400">
                      {row.totalPredictions}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
