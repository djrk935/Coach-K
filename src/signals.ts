/**
 * Pure analytics over FitnessState — PRs, adherence, deload, trends.
 *
 * Part of Coach K — an AI personal fitness coach.
 * @author Dayan Kijege <dayanhizamaru@gmail.com>
 * @license MIT
 */

import type {
  FitnessState,
  PersonalRecord,
  WorkoutLog,
  BodyMetricEntry
} from "./state";

// ── Helpers ──────────────────────────────────────────────────────────────

const MS_PER_DAY = 86_400_000;

function daysBetween(a: string, b: string): number {
  return (new Date(a).getTime() - new Date(b).getTime()) / MS_PER_DAY;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Epley estimated 1-rep max. Standard formula in S&C literature. */
export function calculateE1RM(weightKg: number, reps: number): number {
  if (reps <= 0 || weightKg <= 0) return 0;
  if (reps === 1) return weightKg;
  return weightKg * (1 + reps / 30);
}

// ── Personal records ─────────────────────────────────────────────────────

/**
 * Recompute the best e1RM for each exercise across the entire workout
 * history. Returns the new PR table. Use this after each new workout
 * is logged to detect any new bests.
 */
export function recomputePersonalRecords(
  workouts: WorkoutLog[]
): PersonalRecord[] {
  const bestPerExercise = new Map<string, PersonalRecord>();

  for (const workout of workouts) {
    for (const exercise of workout.exercises) {
      const key = exercise.name.toLowerCase().trim();
      if (!key) continue;
      for (const set of exercise.sets) {
        if (!set.weightKg || !set.reps) continue;
        const e1rm = calculateE1RM(set.weightKg, set.reps);
        const current = bestPerExercise.get(key);
        if (!current || e1rm > current.e1RmKg) {
          bestPerExercise.set(key, {
            exercise: exercise.name,
            e1RmKg: parseFloat(e1rm.toFixed(2)),
            weightKg: set.weightKg,
            reps: set.reps,
            date: workout.date,
            workoutId: workout.id
          });
        }
      }
    }
  }

  return Array.from(bestPerExercise.values());
}

/**
 * Find PRs set within the last `windowDays` days. Used by the proactive
 * coach to decide whether to celebrate a recent win.
 */
export function recentPRs(
  records: PersonalRecord[],
  windowDays = 7
): PersonalRecord[] {
  const today = todayIso();
  return records.filter((pr) => {
    const days = daysBetween(today, pr.date);
    return days >= 0 && days <= windowDays;
  });
}

// ── Streaks & adherence ──────────────────────────────────────────────────

/** Number of days since the most recent logged workout. */
export function daysSinceLastWorkout(workouts: WorkoutLog[]): number | null {
  if (workouts.length === 0) return null;
  const sorted = [...workouts].sort((a, b) => b.date.localeCompare(a.date));
  return Math.floor(daysBetween(todayIso(), sorted[0].date));
}

/** Workouts logged in the trailing N days. */
export function workoutsInLastDays(
  workouts: WorkoutLog[],
  days: number
): number {
  const today = todayIso();
  return workouts.filter((w) => {
    const diff = daysBetween(today, w.date);
    return diff >= 0 && diff <= days;
  }).length;
}

/**
 * Adherence: trailing-7d frequency vs. expected (from profile).
 * Returns 0–1+ ratio (>1 means above expected).
 */
export function adherence7d(
  workouts: WorkoutLog[],
  trainingDaysPerWeek: number | undefined
): { actual: number; expected: number; ratio: number } | null {
  if (!trainingDaysPerWeek) return null;
  const actual = workoutsInLastDays(workouts, 7);
  return {
    actual,
    expected: trainingDaysPerWeek,
    ratio: actual / trainingDaysPerWeek
  };
}

// ── Deload ───────────────────────────────────────────────────────────────

/**
 * Heuristic: deload is due if the client has trained for 4+ consecutive
 * weeks at >=80% of expected frequency, OR if average RPE in last 14d is >= 8.5.
 */
export function deloadDue(
  workouts: WorkoutLog[],
  trainingDaysPerWeek: number | undefined
): { due: boolean; reason: string } {
  if (workouts.length < 8) return { due: false, reason: "Not enough history" };

  const avgRpe14d = averageRpeInLastDays(workouts, 14);
  if (avgRpe14d !== null && avgRpe14d >= 8.5) {
    return {
      due: true,
      reason: `Average RPE over last 14 days is ${avgRpe14d.toFixed(1)} — sustained high intensity.`
    };
  }

  if (trainingDaysPerWeek) {
    let consecutiveHardWeeks = 0;
    for (let week = 0; week < 6; week++) {
      const start = week * 7;
      const end = start + 7;
      const count = workouts.filter((w) => {
        const d = daysBetween(todayIso(), w.date);
        return d >= start && d < end;
      }).length;
      if (count >= trainingDaysPerWeek * 0.8) consecutiveHardWeeks++;
      else break;
    }
    if (consecutiveHardWeeks >= 4) {
      return {
        due: true,
        reason: `${consecutiveHardWeeks} consecutive weeks at full training load — deload window.`
      };
    }
  }

  return { due: false, reason: "Training load is sustainable." };
}

function averageRpeInLastDays(
  workouts: WorkoutLog[],
  days: number
): number | null {
  const today = todayIso();
  const recent = workouts.filter((w) => {
    const d = daysBetween(today, w.date);
    return d >= 0 && d <= days;
  });
  const rpes: number[] = [];
  for (const w of recent) {
    if (w.perceivedEffort !== undefined) rpes.push(w.perceivedEffort);
    for (const ex of w.exercises) {
      for (const set of ex.sets) {
        if (set.rpe !== undefined) rpes.push(set.rpe);
      }
    }
  }
  if (rpes.length === 0) return null;
  return rpes.reduce((a, b) => a + b, 0) / rpes.length;
}

// ── Body trend ───────────────────────────────────────────────────────────

/**
 * Linear weight trend over the last `windowDays`. Returns null if not
 * enough data. Slope is in kg/day; positive means gaining.
 */
export function bodyWeightTrend(
  metrics: BodyMetricEntry[],
  windowDays = 14
): { slopeKgPerDay: number; totalChangeKg: number; samples: number } | null {
  const today = todayIso();
  const recent = metrics
    .filter((m) => {
      if (m.weightKg === undefined) return false;
      const d = daysBetween(today, m.date);
      return d >= 0 && d <= windowDays;
    })
    .sort((a, b) => a.date.localeCompare(b.date));

  if (recent.length < 2) return null;

  const first = recent[0];
  const last = recent[recent.length - 1];
  const days = daysBetween(last.date, first.date);
  if (days <= 0) return null;

  const totalChange = (last.weightKg ?? 0) - (first.weightKg ?? 0);
  return {
    slopeKgPerDay: parseFloat((totalChange / days).toFixed(3)),
    totalChangeKg: parseFloat(totalChange.toFixed(2)),
    samples: recent.length
  };
}

/**
 * Compare body weight trend direction to stated goal.
 * Returns one of "aligned" | "stalled" | "wrong_direction" | "no_data".
 */
export function trendVsGoal(
  trend: ReturnType<typeof bodyWeightTrend>,
  primaryGoal: string | undefined
): "aligned" | "stalled" | "wrong_direction" | "no_data" {
  if (!trend || !primaryGoal) return "no_data";
  const slope = trend.slopeKgPerDay;
  const want = goalWeightDirection(primaryGoal);
  if (want === null) return "no_data";
  if (Math.abs(slope) < 0.02) return "stalled"; // < 0.14 kg/week
  if (Math.sign(slope) === Math.sign(want)) return "aligned";
  return "wrong_direction";
}

function goalWeightDirection(goal: string): -1 | 0 | 1 | null {
  switch (goal) {
    case "fat_loss":
      return -1;
    case "muscle_gain":
    case "aggressive_muscle_gain":
      return 1;
    case "maintenance":
    case "recomposition":
      return 0;
    default:
      return null;
  }
}

// ── Aggregated coaching snapshot ─────────────────────────────────────────

export interface CoachingSnapshot {
  daysSinceLastWorkout: number | null;
  workouts7d: number;
  workouts30d: number;
  adherence7d: ReturnType<typeof adherence7d>;
  recentPRs: PersonalRecord[];
  deload: { due: boolean; reason: string };
  weightTrend: ReturnType<typeof bodyWeightTrend>;
  goalAlignment: ReturnType<typeof trendVsGoal>;
  totalWorkouts: number;
  hasProfile: boolean;
}

export function buildCoachingSnapshot(state: FitnessState): CoachingSnapshot {
  const records = state.personalRecords;
  return {
    daysSinceLastWorkout: daysSinceLastWorkout(state.workoutLogs),
    workouts7d: workoutsInLastDays(state.workoutLogs, 7),
    workouts30d: workoutsInLastDays(state.workoutLogs, 30),
    adherence7d: adherence7d(
      state.workoutLogs,
      state.profile.trainingDaysPerWeek
    ),
    recentPRs: recentPRs(records, 7),
    deload: deloadDue(state.workoutLogs, state.profile.trainingDaysPerWeek),
    weightTrend: bodyWeightTrend(state.bodyMetrics, 14),
    goalAlignment: trendVsGoal(
      bodyWeightTrend(state.bodyMetrics, 14),
      state.profile.primaryGoal
    ),
    totalWorkouts: state.workoutLogs.length,
    hasProfile: Object.keys(state.profile).length > 0
  };
}
