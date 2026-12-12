import type { Impact, Priority, Urgency } from "./model";

/** Weights from the design spec: 价值 40% · 影响 35% · 紧急 25%. */
export const WEIGHTS = { value: 40, impact: 35, urgency: 25 } as const;

export const IMPACT_SCORE: Record<Impact, number> = { team: 2, multi_team: 4, platform: 5 };
export const URGENCY_SCORE: Record<Urgency, number> = { low: 2, medium: 3, high: 4, critical: 5 };

/** Lower bounds (inclusive) of the suggested score for each priority. */
export const PRIORITY_THRESHOLDS: ReadonlyArray<[Priority, number]> = [
  ["P0", 4.2],
  ["P1", 3.4],
  ["P2", 2.5],
];

export interface ScoreInput {
  value: number;
  impact: Impact;
  urgency: Urgency;
}

/**
 * Suggested score on a 1–5 scale, rounded to one decimal place as it is
 * displayed. Computed in integer hundredths so 3.75 rounds to 3.8 instead of
 * falling victim to binary floating point.
 */
export function suggestedScore({ value, impact, urgency }: ScoreInput): number {
  if (!Number.isInteger(value) || value < 1 || value > 5) {
    throw new RangeError(`value must be an integer 1–5, got ${value}`);
  }
  const hundredths =
    value * WEIGHTS.value +
    IMPACT_SCORE[impact] * WEIGHTS.impact +
    URGENCY_SCORE[urgency] * WEIGHTS.urgency;
  return Math.round(hundredths / 10) / 10;
}

export function priorityForScore(score: number): Priority {
  for (const [priority, min] of PRIORITY_THRESHOLDS) {
    if (score >= min) return priority;
  }
  return "P3";
}

export function suggestPriority(input: ScoreInput): { score: number; priority: Priority } {
  const score = suggestedScore(input);
  return { score, priority: priorityForScore(score) };
}
