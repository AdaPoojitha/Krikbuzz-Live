/**
 * Pure validator for grounded one-line ball commentary.
 * Rejects invented shots/weather/crowd details, contradictory outcomes,
 * and fabricated numbers not present in the source ball record.
 */

const FORBIDDEN_HALLUCINATION_PATTERNS = [
  /\b(cover drive|square cut|pull shot|hook shot|sweep shot|helicopter shot|reverse sweep|yorker|bouncer|googly|doosra)\b/i,
  /\b(mid-?wicket|mid-?off|mid-?on|long-?off|long-?on|deep square|third man|fine leg|point|slip|gully|silly point|boundary rider)\b/i,
  /\b(rain|weather|sunny|cloudy|windy|breeze|dew|humidity|pitch crack|crowd roar|stadium erupt|packed crowd|cheering fans)\b/i,
];

function collectAllowedNumbers(ball) {
  const allowed = new Set([
    ball.runsOffBat,
    ball.extras,
    ball.totalRuns,
    ball.over,
    ball.delivery,
    ball.scoreAfter?.runs,
    ball.scoreAfter?.wickets,
    ball.scoreAfter?.innings,
    ball.scoreAfter?.target,
  ].filter((n) => n !== null && n !== undefined));

  // Allow decimal pieces of overs string (e.g. "2.5" -> "2", "5")
  const oversParts = String(ball.scoreAfter?.overs || '').split('.');
  for (const part of oversParts) {
    if (/^\d+$/.test(part)) allowed.add(Number(part));
  }
  return allowed;
}

export function validateCommentaryLine(ball, rawText) {
  if (typeof rawText !== 'string') {
    return { valid: false, reason: 'Commentary must be a string' };
  }

  const text = rawText.replace(/\s+/g, ' ').trim();
  if (text.length < 8 || text.length > 180) {
    return { valid: false, reason: 'Commentary length out of range (8-180 chars)' };
  }

  for (const pattern of FORBIDDEN_HALLUCINATION_PATTERNS) {
    if (pattern.test(text)) {
      return { valid: false, reason: `Contains invented cricket detail (${pattern})` };
    }
  }

  const lower = text.toLowerCase();

  // Contradiction guards
  if (ball.wicket?.isWicket) {
    if (/\b(dot ball|no wicket|survives|safe at the crease)\b/.test(lower)) {
      return { valid: false, reason: 'Contradicts wicket outcome' };
    }
  } else {
    if (/\b(wicket!|out!|dismissed|bowled out|caught out|lbw out|run out)\b/.test(lower)) {
      return { valid: false, reason: 'Claims wicket on non-wicket delivery' };
    }
  }

  if (ball.runsOffBat === 4 && /\b(six!|a six|hits six|for six|maximum)\b/.test(lower)) {
    return { valid: false, reason: 'Describes a four as a six' };
  }
  if (ball.runsOffBat === 6 && /\b(four!|a four|hits four|for four)\b/.test(lower)) {
    return { valid: false, reason: 'Describes a six as a four' };
  }
  if (ball.runsOffBat === 0 && ball.extras === 0 && !ball.wicket?.isWicket) {
    if (/\b(boundary|four!|six!|maximum|for four|for six)\b/.test(lower)) {
      return { valid: false, reason: 'Describes a dot ball as a boundary' };
    }
  }

  if (ball.extraType === 'wide' && !/\bwide\b/.test(lower)) {
    return { valid: false, reason: 'Wide ball commentary must mention wide' };
  }
  if (ball.extraType === 'noball' && !/\bno[- ]ball\b/.test(lower)) {
    return { valid: false, reason: 'No-ball commentary must mention no-ball' };
  }

  // Reject fabricated numbers not matching any fact on this ball
  const allowedNumbers = collectAllowedNumbers(ball);
  const foundDigits = text.match(/\b\d+\b/g) || [];
  for (const token of foundDigits) {
    if (!allowedNumbers.has(Number(token))) {
      return { valid: false, reason: `Contains unsupported number: ${token}` };
    }
  }

  return { valid: true, text };
}
