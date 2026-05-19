/**
 * Persisted state schema for the Coach K agent.
 *
 * Part of Coach K — an AI personal fitness coach.
 * @author Dayan Kijege <dayanhizamaru@gmail.com>
 * @license MIT
 */

export interface ExerciseSet {
  reps?: number;
  weightKg?: number;
  durationSecs?: number;
  distanceMeters?: number;
  rpe?: number;
}

export interface ExerciseLog {
  name: string;
  sets: ExerciseSet[];
  notes?: string;
}

export interface WorkoutLog {
  id: string;
  date: string;
  name: string;
  exercises: ExerciseLog[];
  durationMinutes?: number;
  notes?: string;
  perceivedEffort?: number;
}

export interface BodyMetricEntry {
  date: string;
  weightKg?: number;
  bodyFatPercent?: number;
  chestCm?: number;
  waistCm?: number;
  hipsCm?: number;
  bicepCm?: number;
  thighCm?: number;
}

/**
 * Day-of-week schedule entry. e.g. { day: "monday", timeOfDay: "06:30" }.
 * Used to plan when training fits into life.
 */
export interface ScheduleSlot {
  day:
    | "monday"
    | "tuesday"
    | "wednesday"
    | "thursday"
    | "friday"
    | "saturday"
    | "sunday";
  timeOfDay?: string; // HH:MM, 24h
  availableMinutes?: number;
}

export interface FitnessProfile {
  // Identity & demographics
  name?: string;
  age?: number;
  sex?: string;
  heightCm?: number;
  weightKg?: number;
  bodyFatPercent?: number;

  // Training context
  trainingExperience?: string;
  fitnessLevel?: string;
  primaryGoal?: string;
  secondaryGoals?: string[];
  timelineWeeks?: number;
  sportFocus?: string;
  trainingDaysPerWeek?: number;
  sessionDurationMinutes?: number;
  weeklySchedule?: ScheduleSlot[];
  availableEquipment?: string[];
  gymAccessType?: string;

  // Health
  injuries?: string[];
  currentPainAreas?: string[];
  medicalLimitations?: string[];

  // Lifestyle
  sleepHoursPerNight?: number;
  sleepBedtime?: string;
  sleepWaketime?: string;
  stressLevel?: number;
  activityLevel?: string;

  // Nutrition
  dietStyle?: string;
  dietaryRestrictions?: string[];
  foodBudgetTier?: "low" | "moderate" | "high";
  supplements?: string[];

  // Psychology
  biggestStruggle?: string;
  motivationLevel?: number;
  preferredCoachingTone?:
    | "direct"
    | "warm"
    | "tough_love"
    | "analytical"
    | "balanced";
}

// ── Pain tracking ────────────────────────────────────────────────────────

export interface PainLog {
  id: string;
  date: string;
  area: string; // "left knee", "lower back", etc.
  level: number; // 1–10
  type?: string; // "sharp" | "dull" | "achy" | "burning" | etc.
  trigger?: string;
  exercises?: string[];
  notes?: string;
  resolvedDate?: string;
}

// ── Meal tracking ────────────────────────────────────────────────────────

export interface MealLog {
  id: string;
  date: string; // YYYY-MM-DD
  mealType?:
    | "breakfast"
    | "lunch"
    | "dinner"
    | "snack"
    | "pre_workout"
    | "post_workout";
  description: string;
  estimatedKcal?: number;
  estimatedProteinG?: number;
  estimatedCarbsG?: number;
  estimatedFatG?: number;
  mealScore?: number; // 1–10, coach-assigned
  goalAlignment?: "supports" | "neutral" | "works_against";
  notes?: string;
}

// ── Personal records ─────────────────────────────────────────────────────

export interface PersonalRecord {
  exercise: string;
  e1RmKg: number;
  weightKg: number;
  reps: number;
  date: string;
  workoutId: string;
}

// ── Top-level state ──────────────────────────────────────────────────────

export interface FitnessState {
  profile: FitnessProfile;
  workoutLogs: WorkoutLog[];
  bodyMetrics: BodyMetricEntry[];
  painLogs: PainLog[];
  mealLogs: MealLog[];
  personalRecords: PersonalRecord[];
}

export function emptyFitnessState(): FitnessState {
  return {
    profile: {},
    workoutLogs: [],
    bodyMetrics: [],
    painLogs: [],
    mealLogs: [],
    personalRecords: []
  };
}

export function normalizeFitnessState(
  s: Partial<FitnessState> | null | undefined
): FitnessState {
  return {
    profile: s?.profile ?? {},
    workoutLogs: s?.workoutLogs ?? [],
    bodyMetrics: s?.bodyMetrics ?? [],
    painLogs: s?.painLogs ?? [],
    mealLogs: s?.mealLogs ?? [],
    personalRecords: s?.personalRecords ?? []
  };
}
