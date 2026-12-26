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

  // Contradiction guards (both directions: never omit real events, never invent false events)
  if (ball.wicket?.isWicket) {
    if (/\b(dot ball|no wicket|survives|safe at the crease)\b/.test(lower)) {
      return { valid: false, reason: 'Contradicts wicket outcome' };
    }
  } else {
    if (/\b(wicket|wicket!|takes a wicket|takes the wicket|out!|dismissed|bowled out|caught out|lbw out|run out)\b/.test(lower)) {
      return { valid: false, reason: 'Claims wicket on non-wicket delivery' };
    }
  }

  if (ball.extraType === 'wide') {
    if (!/\bwide\b/.test(lower)) {
      return { valid: false, reason: 'Wide ball commentary must mention wide' };
    }
  } else if (/\bwide\b/.test(lower)) {
    return { valid: false, reason: 'Claims wide on non-wide delivery' };
  }

  if (ball.extraType === 'noball') {
    if (!/\bno[- ]ball\b/.test(lower)) {
      return { valid: false, reason: 'No-ball commentary must mention no-ball' };
    }
  } else if (/\bno[- ]ball\b/.test(lower)) {
    return { valid: false, reason: 'Claims no-ball on legal delivery' };
  }

  if (ball.runsOffBat === 4 && /\b(six!|a six|hits six|for six|maximum)\b/.test(lower)) {
    return { valid: false, reason: 'Describes a four as a six' };
  }
  if (ball.runsOffBat === 6 && /\b(four!|a four|hits four|for four)\b/.test(lower)) {
    return { valid: false, reason: 'Describes a six as a four' };
  }
  if (!ball.extraType && !ball.wicket?.isWicket) {
    if (ball.runsOffBat === 0 && /\b(single|double|triple|boundary|four!|six!|maximum|for four|for six|1 run|2 runs|3 runs|4 runs|6 runs)\b/.test(lower)) {
      return { valid: false, reason: 'Describes a dot ball with runs' };
    }
    if (ball.runsOffBat === 1 && /\b(double|triple|boundary|for four|for six|2 runs|3 runs|4 runs|6 runs)\b/.test(lower)) {
      return { valid: false, reason: 'Describes a single with wrong run count' };
    }
    if (ball.runsOffBat === 2 && /\b(single|triple|boundary|for four|for six|1 run|3 runs|4 runs|6 runs)\b/.test(lower)) {
      return { valid: false, reason: 'Describes a double with wrong run count' };
    }
    if (ball.runsOffBat === 3 && /\b(single|double|boundary|for four|for six|1 run|2 runs|4 runs|6 runs)\b/.test(lower)) {
      return { valid: false, reason: 'Describes a triple with wrong run count' };
    }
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

/**
 * Compact canonical delivery event key sent to small local LLMs in constrained mode.
 */
export function classifyDeliveryKey(ball) {
  if (ball.wicket?.isWicket) return `wicket_${ball.wicket.type || 'out'}`.replace(/\s+/g, '_');
  if (ball.extraType === 'wide') return 'wide';
  if (ball.extraType === 'noball') return 'noball';
  if (ball.runsOffBat === 0) return 'dot';
  if (ball.runsOffBat === 1) return 'single';
  if (ball.runsOffBat === 2) return 'double';
  if (ball.runsOffBat === 3) return 'triple';
  if (ball.runsOffBat === 4) return 'four';
  if (ball.runsOffBat === 6) return 'six';
  return 'runs';
}

const LEAD_FORBIDDEN_EVENT_WORDS =
  /\b(wide|wides|no[- ]?ball|wicket|wickets|out|dismissed|bowled|caught|lbw|stumped|run out|four|fours|six|sixes|boundary|boundaries|maximum|dot|dots|single|singles|double|doubles|triple|triples|century|fifty|hat[- ]?trick|extra|extras|sim)\b/i;

const LEAD_DOT_CONTRADICTIONS =
  /\b(big hit|massive|huge|crushing|smashes|blasts|launches|breakthrough|blow|strikes|huge moment|fireworks|explodes)\b/i;

const LEAD_ACTION_CONTRADICTIONS =
  /\b(quiet|calm|dot|no progress|stalls|dry spell|nothing doing|tight defense)\b/i;

/**
 * Validates a short AI-generated lead phrase (2-8 words, zero digits,
 * zero event/outcome nouns, zero invented cricket details) used in
 * `constrained` mode alongside verified database ball facts.
 */
export function validateConstrainedLead(ball, rawLead) {
  if (typeof rawLead !== 'string') {
    return { valid: false, reason: 'Lead phrase must be a string' };
  }

  // Strip surrounding quotes/punctuation noise cleanly.
  const lead = rawLead
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/[.!?,;:—–-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (lead.length < 6 || lead.length > 56) {
    return { valid: false, reason: 'Lead length out of range (6-56 chars)' };
  }

  const words = lead.split(' ');
  if (words.length < 2 || words.length > 8) {
    return { valid: false, reason: 'Lead word count out of range (2-8 words)' };
  }

  if (/\d/.test(lead)) {
    return { valid: false, reason: 'Lead must not contain digits' };
  }

  if (!/^[A-Za-z][A-Za-z' -]*$/.test(lead)) {
    return { valid: false, reason: 'Lead contains disallowed characters' };
  }

  for (const pattern of FORBIDDEN_HALLUCINATION_PATTERNS) {
    if (pattern.test(lead)) {
      return { valid: false, reason: `Lead contains invented cricket detail (${pattern})` };
    }
  }

  if (LEAD_FORBIDDEN_EVENT_WORDS.test(lead)) {
    return { valid: false, reason: 'Lead must not repeat or invent delivery event words' };
  }

  const lower = lead.toLowerCase();
  const isDot = !ball.wicket?.isWicket && !ball.extraType && ball.runsOffBat === 0;
  const isBigEvent = Boolean(ball.wicket?.isWicket) || ball.runsOffBat >= 4;

  if (isDot && LEAD_DOT_CONTRADICTIONS.test(lower)) {
    return { valid: false, reason: 'Lead tone contradicts dot delivery' };
  }
  if (isBigEvent && LEAD_ACTION_CONTRADICTIONS.test(lower)) {
    return { valid: false, reason: 'Lead tone contradicts boundary/wicket' };
  }

  // Ensure proper sentence casing without trailing punctuation.
  const normalized = lead.charAt(0).toUpperCase() + lead.slice(1);
  return { valid: true, lead: normalized };
}

/**
 * Renders an authoritative verified fact clause directly from the stored MongoDB
 * Ball document, prefixed by the validated AI-authored lead phrase.
 */
export function composeConstrainedCommentary(ball, validatedLead) {
  const score = `${ball.scoreAfter.runs}/${ball.scoreAfter.wickets}, ${ball.scoreAfter.overs}`;
  let factClause;

  if (ball.wicket?.isWicket) {
    const type = ball.wicket.type || 'out';
    const outBatter = ball.wicket.batterOut || ball.batter;
    factClause = `WICKET (${type}), ${outBatter} out off ${ball.bowler}`;
  } else if (ball.extraType === 'wide') {
    factClause = `wide by ${ball.bowler}, +${ball.extras} extra${ball.extras === 1 ? '' : 's'}`;
  } else if (ball.extraType === 'noball') {
    factClause = `no-ball by ${ball.bowler}, +${ball.extras} extra${ball.extras === 1 ? '' : 's'}`;
  } else if (ball.runsOffBat === 0) {
    factClause = `${ball.batter} plays a dot ball off ${ball.bowler}`;
  } else if (ball.runsOffBat === 1) {
    factClause = `${ball.batter} takes 1 run off ${ball.bowler}`;
  } else if (ball.runsOffBat === 4) {
    factClause = `${ball.batter} hits 4 runs off ${ball.bowler}`;
  } else if (ball.runsOffBat === 6) {
    factClause = `${ball.batter} hits 6 runs off ${ball.bowler}`;
  } else {
    factClause = `${ball.batter} takes ${ball.runsOffBat} runs off ${ball.bowler}`;
  }

  return `${validatedLead} — ${factClause}. (${score})`;
}
