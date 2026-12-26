import { useCallback, useEffect, useRef, useState } from 'react';

const RECENT_BALLS_LIMIT = 24;
const CHAT_HISTORY_LIMIT = 50;
const BASE_BACKOFF_MS = 500;
const MAX_BACKOFF_MS = 15000;

function getStorageKey(matchId) {
  return `krikbuzz_last_seq_${matchId}`;
}

function readSavedSeq(matchId) {
  try {
    const raw = window.localStorage.getItem(getStorageKey(matchId));
    if (!raw || !/^\d+$/.test(raw)) return 0;
    const num = Number(raw);
    return Number.isSafeInteger(num) && num >= 0 ? num : 0;
  } catch {
    return 0;
  }
}

function saveSeq(matchId, seq) {
  try {
    window.localStorage.setItem(getStorageKey(matchId), String(seq));
  } catch {
    // Ignore restricted storage errors.
  }
}

function buildWsUrl(matchId, since) {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${encodeURIComponent(String(since))}`;
}

/**
 * Shared single-socket hook for match score, ball feed, AI commentary,
 * prediction windows, live leaderboard, and realtime fan chat.
 * Handles browser offline/online events, manual retry, StrictMode cleanup,
 * gap detection, and exponential backoff with jitter.
 */
export function useMatchSocket(matchId = 'demo') {
  const [match, setMatch] = useState(null);
  const [recentBalls, setRecentBalls] = useState([]);
  const [predictionWindow, setPredictionWindow] = useState(null);
  const [leaderboard, setLeaderboard] = useState([]);
  const [leaderboardLoading, setLeaderboardLoading] = useState(true);
  const [leaderboardError, setLeaderboardError] = useState('');
  const [chatMessages, setChatMessages] = useState([]);
  const [chatLoading, setChatLoading] = useState(true);
  const [chatError, setChatError] = useState('');
  const [connectionState, setConnectionState] = useState('connecting');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [reconnectTick, setReconnectTick] = useState(0);

  const socketRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const lastSeqRef = useRef(0);
  const retryAttemptRef = useRef(0);
  const unmountedRef = useRef(false);

  const retryConnection = useCallback(() => {
    retryAttemptRef.current = 0;
    setError('');
    setReconnectTick((t) => t + 1);
  }, []);

  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      setReconnectTick((t) => t + 1);
    };
    const onOffline = () => {
      setIsOnline(false);
      setConnectionState('disconnected');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    unmountedRef.current = false;

    function clearReconnectTimer() {
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
    }

    function closeActiveSocket() {
      const ws = socketRef.current;
      socketRef.current = null;
      if (ws) {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        try {
          if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
            ws.close(1000, 'Client cleanup');
          }
        } catch {
          // ignore
        }
      }
    }

    function mergeChatMessage(msg) {
      if (!msg?.id) return;
      setChatMessages((prev) => {
        if (prev.some((item) => item.id === msg.id)) return prev;
        const next = [...prev, msg];
        return next.length > 100 ? next.slice(next.length - 100) : next;
      });
    }

    async function refreshChatHistory() {
      try {
        const res = await fetch(
          `/api/matches/${encodeURIComponent(matchId)}/chat?limit=${CHAT_HISTORY_LIMIT}`,
          { headers: { Accept: 'application/json' } }
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!unmountedRef.current && Array.isArray(data.messages)) {
          setChatMessages(data.messages);
          setChatError('');
          setChatLoading(false);
        }
      } catch (err) {
        if (!unmountedRef.current) {
          setChatError(err instanceof Error ? err.message : 'Unable to load chat history');
          setChatLoading(false);
        }
      }
    }

    async function refreshLeaderboard() {
      try {
        const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`, {
          headers: { Accept: 'application/json' },
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!unmountedRef.current && Array.isArray(data.leaderboard)) {
          setLeaderboard(data.leaderboard);
          setLeaderboardError('');
          setLeaderboardLoading(false);
        }
      } catch (err) {
        if (!unmountedRef.current) {
          setLeaderboardError(err instanceof Error ? err.message : 'Unable to load leaderboard');
          setLeaderboardLoading(false);
        }
      }
    }

    async function refreshWindow() {
      try {
        const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/predictions/window`, {
          headers: { Accept: 'application/json' },
        });
        if (!res.ok) return;
        const data = await res.json();
        if (!unmountedRef.current && data?.window) {
          setPredictionWindow(data.window);
        }
      } catch {
        // Non-fatal
      }
    }

    async function refreshMatchSnapshot() {
      try {
        const res = await fetch('/api/matches', { headers: { Accept: 'application/json' } });
        if (!res.ok) return;
        const data = await res.json();
        const found = (data.matches || []).find((m) => m.matchId === matchId);
        if (!unmountedRef.current && found) {
          setMatch(found);
        }
      } catch {
        // Non-fatal
      }
    }

    function applyBallMessage(ball) {
      if (ball?.type !== 'ball' || ball.matchId !== matchId || !Number.isInteger(ball.seq)) {
        return;
      }

      const currentSeq = lastSeqRef.current;
      if (ball.seq <= currentSeq) return;

      if (currentSeq > 0 && ball.seq > currentSeq + 1) {
        setConnectionState('reconnecting');
        closeActiveSocket();
        scheduleReconnect();
        return;
      }

      lastSeqRef.current = ball.seq;
      saveSeq(matchId, ball.seq);

      setRecentBalls((prev) => {
        if (prev.some((b) => b.seq === ball.seq)) return prev;
        return [ball, ...prev].slice(0, RECENT_BALLS_LIMIT);
      });

      setMatch((prev) => {
        if (!prev) return prev;
        const cycleChanged = prev.cycleId !== ball.cycleId;
        const inningsChanged = prev.innings !== ball.innings;

        const baseBatters = cycleChanged || inningsChanged ? [] : [...(prev.batterStats || [])];
        const bIdx = baseBatters.findIndex((b) => b.name === ball.batter);
        if (bIdx >= 0) {
          const cur = baseBatters[bIdx];
          baseBatters[bIdx] = {
            ...cur,
            runs: cur.runs + (ball.runsOffBat || 0),
            balls: cur.balls + (ball.legal ? 1 : 0),
            fours: cur.fours + (ball.runsOffBat === 4 ? 1 : 0),
            sixes: cur.sixes + (ball.runsOffBat === 6 ? 1 : 0),
            out: cur.out || Boolean(ball.wicket?.isWicket),
          };
        } else {
          baseBatters.push({
            name: ball.batter,
            runs: ball.runsOffBat || 0,
            balls: ball.legal ? 1 : 0,
            fours: ball.runsOffBat === 4 ? 1 : 0,
            sixes: ball.runsOffBat === 6 ? 1 : 0,
            out: Boolean(ball.wicket?.isWicket),
            dismissal: ball.wicket?.type || null,
          });
        }

        const baseBowlers = cycleChanged || inningsChanged ? [] : [...(prev.bowlerStats || [])];
        const bwIdx = baseBowlers.findIndex((bw) => bw.name === ball.bowler);
        const updateBowlerOvers = (lb) => `${Math.floor(lb / 6)}.${lb % 6}`;
        if (bwIdx >= 0) {
          const cur = baseBowlers[bwIdx];
          const nextLegal = cur.legalBalls + (ball.legal ? 1 : 0);
          const bowlerWkt =
            ball.wicket?.isWicket && ball.wicket?.type !== 'run out' ? 1 : 0;
          baseBowlers[bwIdx] = {
            ...cur,
            legalBalls: nextLegal,
            overs: updateBowlerOvers(nextLegal),
            runs: cur.runs + (ball.totalRuns || 0),
            wickets: cur.wickets + bowlerWkt,
          };
        } else {
          const nextLegal = ball.legal ? 1 : 0;
          baseBowlers.push({
            name: ball.bowler,
            legalBalls: nextLegal,
            overs: updateBowlerOvers(nextLegal),
            runs: ball.totalRuns || 0,
            wickets: ball.wicket?.isWicket && ball.wicket?.type !== 'run out' ? 1 : 0,
          });
        }

        const overCompleted = ball.legal && ball.scoreAfter.legalBalls % 6 === 0;
        const nextOverRuns =
          cycleChanged || inningsChanged || overCompleted
            ? 0
            : (prev.currentOverRuns || 0) + (ball.totalRuns || 0);

        return {
          ...prev,
          cycleId: ball.cycleId,
          cycleNumber: ball.cycleNumber,
          innings: ball.innings,
          target: ball.scoreAfter.target ?? (cycleChanged ? null : prev.target),
          score: {
            runs: ball.scoreAfter.runs,
            wickets: ball.scoreAfter.wickets,
            legalBalls: ball.scoreAfter.legalBalls,
            overs: ball.scoreAfter.overs,
            runRate: ball.scoreAfter.runRate,
          },
          currentOverRuns: nextOverRuns,
          batterStats: baseBatters,
          bowlerStats: baseBowlers,
          lastSeq: ball.seq,
        };
      });
    }

    function scheduleReconnect() {
      if (unmountedRef.current || reconnectTimerRef.current) return;
      const attempt = retryAttemptRef.current;
      retryAttemptRef.current = attempt + 1;
      const exp = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * Math.pow(2, attempt));
      const jitter = Math.floor(Math.random() * 250);

      setConnectionState('reconnecting');
      reconnectTimerRef.current = setTimeout(() => {
        reconnectTimerRef.current = null;
        if (!unmountedRef.current) {
          openSocket(lastSeqRef.current);
        }
      }, exp + jitter);
    }

    function openSocket(sinceSeq) {
      if (unmountedRef.current) return;
      closeActiveSocket();

      const ws = new WebSocket(buildWsUrl(matchId, sinceSeq));
      socketRef.current = ws;

      ws.onopen = () => {
        if (unmountedRef.current || socketRef.current !== ws) {
          ws.close();
          return;
        }
        const isReconnect = retryAttemptRef.current > 0;
        retryAttemptRef.current = 0;
        setConnectionState('live');
        setError('');
        if (isReconnect) {
          refreshMatchSnapshot();
          refreshLeaderboard();
          refreshWindow();
          refreshChatHistory();
        }
      };

      ws.onmessage = (event) => {
        if (unmountedRef.current || socketRef.current !== ws) return;
        try {
          const payload = JSON.parse(event.data);
          if (payload?.type === 'ball') {
            applyBallMessage(payload);
            // Sync server-authoritative strike rotation / next batter / innings summary on transitions.
            if (
              payload?.wicket?.isWicket ||
              payload?.runsOffBat % 2 === 1 ||
              (payload?.scoreAfter?.legalBalls % 6 === 0 && payload?.legal)
            ) {
              refreshMatchSnapshot();
            }
          } else if (payload?.type === 'leaderboard' && payload.matchId === matchId) {
            setLeaderboard(Array.isArray(payload.leaderboard) ? payload.leaderboard : []);
            setLeaderboardError('');
            setLeaderboardLoading(false);
          } else if (payload?.type === 'prediction_window' && payload.matchId === matchId) {
            setPredictionWindow(payload.window);
          } else if (payload?.type === 'chat' && payload.matchId === matchId && payload.message) {
            mergeChatMessage(payload.message);
          } else if (
            payload?.type === 'commentary' &&
            payload.matchId === matchId &&
            Number.isInteger(payload.seq)
          ) {
            setRecentBalls((prev) =>
              prev.map((ball) =>
                ball.seq === payload.seq
                  ? {
                      ...ball,
                      commentary: payload.commentary,
                      commentaryStatus: 'completed',
                      commentaryModel: payload.model || ball.commentaryModel || null,
                    }
                  : ball
              )
            );
          }
        } catch {
          // Ignore malformed frame safely.
        }
      };

      ws.onerror = () => {
        if (unmountedRef.current || socketRef.current !== ws) return;
        setError('Live connection interrupted. Retrying automatically while keeping the last known score.');
      };

      ws.onclose = (event) => {
        if (unmountedRef.current || socketRef.current !== ws) return;
        socketRef.current = null;
        if (event.code === 1000) {
          setConnectionState('disconnected');
        } else {
          scheduleReconnect();
        }
      };
    }

    async function bootstrap() {
      setConnectionState('connecting');
      setError('');

      try {
        const matchRes = await fetch('/api/matches', {
          headers: { Accept: 'application/json' },
        });
        if (!matchRes.ok) {
          throw new Error(`Matches API returned HTTP ${matchRes.status}`);
        }
        const matchData = await matchRes.json();
        const snapshot = (matchData.matches || []).find((m) => m.matchId === matchId);
        if (!snapshot) {
          throw new Error(`Match "${matchId}" was not found.`);
        }

        if (unmountedRef.current) return;
        setMatch(snapshot);

        const recentSince = Math.max(0, snapshot.lastSeq - RECENT_BALLS_LIMIT);
        const [ballsRes] = await Promise.all([
          fetch(`/api/matches/${encodeURIComponent(matchId)}/balls?since=${recentSince}`, {
            headers: { Accept: 'application/json' },
          }),
          refreshLeaderboard(),
          refreshWindow(),
          refreshChatHistory(),
        ]);

        if (ballsRes.ok) {
          const ballsData = await ballsRes.json();
          const initialBalls = Array.isArray(ballsData.balls) ? ballsData.balls : [];
          if (!unmountedRef.current) {
            setRecentBalls(
              [...initialBalls].sort((a, b) => b.seq - a.seq).slice(0, RECENT_BALLS_LIMIT)
            );
          }
        }

        if (unmountedRef.current) return;
        const savedSeq = readSavedSeq(matchId);
        const startSince =
          savedSeq > 0 && savedSeq <= snapshot.lastSeq && snapshot.lastSeq - savedSeq <= 500
            ? savedSeq
            : snapshot.lastSeq;
        lastSeqRef.current = startSince;
        saveSeq(matchId, snapshot.lastSeq);
        setLoading(false);

        openSocket(startSince);
      } catch (err) {
        if (!unmountedRef.current) {
          setError(err instanceof Error ? err.message : 'Unable to connect to match feed');
          setConnectionState('disconnected');
          setLoading(false);
        }
      }
    }

    bootstrap();

    return () => {
      unmountedRef.current = true;
      clearReconnectTimer();
      closeActiveSocket();
    };
  }, [matchId, reconnectTick]);

  return {
    match,
    recentBalls,
    predictionWindow,
    leaderboard,
    leaderboardLoading,
    leaderboardError,
    chatMessages,
    chatLoading,
    chatError,
    connectionState,
    isOnline,
    error,
    loading,
    retryConnection,
  };
}
