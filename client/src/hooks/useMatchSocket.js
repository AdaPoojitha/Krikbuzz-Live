import { useEffect, useRef, useState } from 'react';

const RECENT_BALLS_LIMIT = 24;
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
 * Reusable live match hook using:
 * 1. One initial REST snapshot (no full archive download on normal page load).
 * 2. Native WebSocket `/ws?matchId=<id>&since=<seq>` for live balls & catch-up replay.
 * 3. Exponential backoff + jitter reconnect from the last applied `seq`.
 * 4. Strict single-socket guard, StrictMode cleanup safety, dedup, and gap detection.
 */
export function useMatchSocket(matchId = 'demo') {
  const [match, setMatch] = useState(null);
  const [recentBalls, setRecentBalls] = useState([]);
  const [connectionState, setConnectionState] = useState('connecting'); // connecting | live | reconnecting | disconnected
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const socketRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const lastSeqRef = useRef(0);
  const retryAttemptRef = useRef(0);
  const unmountedRef = useRef(false);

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

    function applyBallMessage(ball) {
      if (ball?.type !== 'ball' || ball.matchId !== matchId || !Number.isInteger(ball.seq)) {
        return;
      }

      const currentSeq = lastSeqRef.current;
      // Ignore duplicate / already-applied sequence numbers.
      if (ball.seq <= currentSeq) {
        return;
      }

      // Gap detected! Reconnect from last successfully applied seq so replay fills the gap.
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
        const nextScore = {
          runs: ball.scoreAfter.runs,
          wickets: ball.scoreAfter.wickets,
          legalBalls: ball.scoreAfter.legalBalls,
          overs: ball.scoreAfter.overs,
          runRate: ball.scoreAfter.runRate,
        };
        return {
          ...prev,
          cycleId: ball.cycleId,
          cycleNumber: ball.cycleNumber,
          innings: ball.innings,
          target: ball.scoreAfter.target ?? (cycleChanged ? null : prev.target),
          score: nextScore,
          lastSeq: ball.seq,
        };
      });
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
        // Non-fatal; WS keeps live updates flowing.
      }
    }

    function scheduleReconnect() {
      if (unmountedRef.current || reconnectTimerRef.current) return;
      const attempt = retryAttemptRef.current;
      retryAttemptRef.current = attempt + 1;
      const exp = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * Math.pow(2, attempt));
      const jitter = Math.floor(Math.random() * 250);
      const delayMs = exp + jitter;

      setConnectionState('reconnecting');
      reconnectTimerRef.current = setTimeout(() => {
        reconnectTimerRef.current = null;
        if (!unmountedRef.current) {
          openSocket(lastSeqRef.current);
        }
      }, delayMs);
    }

    function openSocket(sinceSeq) {
      if (unmountedRef.current) return;
      closeActiveSocket();

      const wsUrl = buildWsUrl(matchId, sinceSeq);
      const ws = new WebSocket(wsUrl);
      socketRef.current = ws;

      ws.onopen = () => {
        if (unmountedRef.current || socketRef.current !== ws) {
          ws.close();
          return;
        }
        retryAttemptRef.current = 0;
        setConnectionState('live');
        setError('');
      };

      ws.onmessage = (event) => {
        if (unmountedRef.current || socketRef.current !== ws) return;
        try {
          const payload = JSON.parse(event.data);
          applyBallMessage(payload);
          // Refresh full batter/bowler snapshot cleanly when over/innings transitions happen.
          if (payload?.scoreAfter?.legalBalls % 6 === 0 && payload?.legal) {
            refreshMatchSnapshot();
          }
        } catch {
          // Ignore malformed frame safely.
        }
      };

      ws.onerror = () => {
        if (unmountedRef.current || socketRef.current !== ws) return;
        setError('Live WebSocket connection interrupted.');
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
      setLoading(true);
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

        // Fetch only the compact recent window (NOT full historical archive).
        const recentSince = Math.max(0, snapshot.lastSeq - RECENT_BALLS_LIMIT);
        const ballsRes = await fetch(
          `/api/matches/${encodeURIComponent(matchId)}/balls?since=${recentSince}`,
          { headers: { Accept: 'application/json' } }
        );
        if (ballsRes.ok) {
          const ballsData = await ballsRes.json();
          const initialBalls = Array.isArray(ballsData.balls) ? ballsData.balls : [];
          if (!unmountedRef.current) {
            setRecentBalls([...initialBalls].sort((a, b) => b.seq - a.seq).slice(0, RECENT_BALLS_LIMIT));
          }
        }

        if (unmountedRef.current) return;
        const savedSeq = readSavedSeq(matchId);
        // Catch up from saved cursor if recent, otherwise start cleanly from the snapshot's lastSeq
        // to avoid pulling an entire historical archive on a fresh page load.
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
  }, [matchId]);

  return { match, recentBalls, connectionState, error, loading };
}
