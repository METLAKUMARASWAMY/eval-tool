const FIRST_STEPS = [1, 3];

// Spaced repetition: good answers push the next review further away.
function nextReview(topic, quality, history) {
  const earlier = history.filter((review) => review.topic === topic);
  const last = earlier[earlier.length - 1];
  const grade = Math.min(5, Math.max(0, Math.round(quality)));
  if (grade < 3) return { topic, grade, ease: last ? Math.max(1.3, last.ease - 0.2) : 2.5, inDays: 1, streak: 0 };
  const ease = Math.max(1.3, (last?.ease ?? 2.5) + 0.1 - (5 - grade) * 0.08);
  const streak = (last?.streak ?? 0) + 1;
  const inDays = FIRST_STEPS[streak - 1] ?? Math.round(last.inDays * ease);
  return { topic, grade, ease, inDays, streak };
}

module.exports = { nextReview };
