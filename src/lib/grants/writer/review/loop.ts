// Grant writer Phase 4 Task 16 (spec §13.5): draft, review, fix, review again, then people decide. A round is a gain when its open critical
// plus major findings went down or its practice score went up. Pure.

export const REVIEW_NO_GAIN_ROUNDS = 2; // [A]; NO_GAIN_ADVICE says this number in words (tied by a test in review.test.ts)
export const NO_GAIN_ADVICE = "Two review rounds brought no gain. A person should decide what to change next.";

/** The rounds in a row, ending with the last, that brought no gain over the round before. The first round has nothing to gain over. */
export function noGainStreak(rounds: { openCriticalMajor: number; points: number | null }[]): number {
  let streak = 0;
  for (let i = 1; i < rounds.length; i++) {
    const [was, now] = [rounds[i - 1]!, rounds[i]!];
    const gain = now.openCriticalMajor < was.openCriticalMajor || (now.points !== null && was.points !== null && now.points > was.points);
    streak = gain ? 0 : streak + 1;
  }
  return streak;
}
