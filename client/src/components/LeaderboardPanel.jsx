import { useAuth } from '../context/AuthContext.jsx';

export default function LeaderboardPanel({ leaderboard = [], loading, error }) {
  const { user } = useAuth();

  return (
    <section
      aria-labelledby="leaderboard-heading"
      className="rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-sm"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 id="leaderboard-heading" className="text-base font-semibold text-white">
          Live Leaderboard
        </h2>
        <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-xs text-slate-300">
          Cumulative
        </span>
      </div>

      {loading && leaderboard.length === 0 ? (
        <p role="status" aria-live="polite" className="mt-3 text-sm text-slate-300">
          Loading rankings…
        </p>
      ) : error ? (
        <p role="alert" className="mt-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
          Failed to load leaderboard: {error}
        </p>
      ) : leaderboard.length === 0 ? (
        <p className="mt-3 rounded-xl border border-slate-800 bg-slate-950/50 px-4 py-3 text-sm text-slate-400">
          No settled predictions yet. Predict the next over to get on the board!
        </p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-xs uppercase tracking-wide text-slate-400">
                <th scope="col" className="pb-2 pr-3">Rank</th>
                <th scope="col" className="pb-2 pr-3">Fan</th>
                <th scope="col" className="pb-2 pr-3 text-right">Points</th>
                <th scope="col" className="pb-2 pr-3 text-right">Exact</th>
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
                    <td className="py-2.5 pr-3 font-semibold tabular-nums">#{row.rank}</td>
                    <td className="py-2.5 pr-3 font-medium">
                      {row.name}
                      {isSelf && (
                        <span className="ml-2 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                          You
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-semibold tabular-nums text-emerald-300">
                      {row.points}
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums text-slate-300">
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
