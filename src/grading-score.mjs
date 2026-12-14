const fractions = { correct: 1, partial: 0.5, incorrect: 0 };
const hasMax = q => Number.isFinite(q.max_score) && q.max_score > 0;
const hasPoints = q => hasMax(q) && Number.isFinite(q.score) && q.score >= 0 && q.score <= q.max_score;

export function summarizeAiScore(questions) {
  const gradable = questions.filter(q => Object.hasOwn(fractions, q.judgment));
  if (!gradable.length) return null;

  const knownWeights = gradable.filter(hasMax);
  const knownTotal = knownWeights.reduce((sum, q) => sum + q.max_score, 0);
  const defaultWeight = knownWeights.length ? knownTotal / knownWeights.length : 1;
  let earned = 0;
  let possible = 0;
  let estimated = gradable.length !== questions.length;
  for (const q of gradable) {
    const weight = hasMax(q) ? q.max_score : defaultWeight;
    const pointsKnown = hasPoints(q);
    earned += pointsKnown ? q.score : weight * fractions[q.judgment];
    possible += weight;
    estimated ||= !hasMax(q) || (!pointsKnown && q.judgment === 'partial');
  }
  const percent = Math.round(1000 * earned / possible) / 10;
  return { percent, estimated, unscored: questions.length - gradable.length };
}
