export interface Checkin {
  id: string;
  goalId: string;
  date: string; // YYYY-MM-DD
  realized: number; // amount realized in the period
  spent: number; // amount saved ("guardado") in the period
  note: string;
}

export interface Goal {
  id: string;
  title: string;
  category: string;
  year: number;
  target: number;
  unit: 'percent' | 'value';
  unitLabel: string;
  estimatedCost: number; // valor a guardar (savings target)
  currency: string;
  cadence: 'weekly' | 'monthly';
  notes: string;
  createdAt: string;
  checkins: Checkin[];
}

// Number() coercion guards against legacy records stored as strings.
export const realizedTotal = (g: Goal) =>
  g.checkins.reduce((sum, c) => sum + (Number(c.realized) || 0), 0);

export const spentTotal = (g: Goal) =>
  g.checkins.reduce((sum, c) => sum + (Number(c.spent) || 0), 0);

/** Progress from the manual "realizado" field alone (0..100). */
export const realizedPct = (g: Goal) =>
  Number(g.target) > 0
    ? Math.min(100, (realizedTotal(g) / Number(g.target)) * 100)
    : 0;

/** Progress from money saved toward the savings target (0..100). */
export const savedPct = (g: Goal) =>
  Number(g.estimatedCost) > 0
    ? Math.min(100, (spentTotal(g) / Number(g.estimatedCost)) * 100)
    : 0;

/**
 * Main progress shown on the bar, the big %, pace and overall average.
 * Saving money counts immediately: guardado / valor a guardar
 * (e.g. 5.000 / 100.000 = 5%). The manual realizado field can only
 * push it further, never hide what was already saved.
 */
export const progressPct = (g: Goal) => Math.max(realizedPct(g), savedPct(g));

export interface MonthBucket {
  year: number;
  month: number; // 0..11
  /** Percentage points of goal progress added by "realizado" check-ins. */
  realizedPp: number;
  /** Percentage points of goal progress added by money saved. */
  savedPp: number;
  /** Raw money saved in the month, summed across goals. */
  savedMoney: number;
}

/**
 * Rolling last-12-months buckets ending in the current month, so a
 * check-in made today always lands on the chart (a Dec 2026 saving
 * for a 2027 goal shows in "dez", not filtered out by the goal year).
 * Both series are percentage points of their goal, so realized (%)
 * and guardado (money) are comparable on one scale.
 */
export function monthlyBuckets(goals: Goal[], now = new Date()): MonthBucket[] {
  const buckets: MonthBucket[] = [];
  const index = new Map<string, MonthBucket>();
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const bucket: MonthBucket = {
      year: d.getFullYear(),
      month: d.getMonth(),
      realizedPp: 0,
      savedPp: 0,
      savedMoney: 0,
    };
    buckets.push(bucket);
    index.set(`${bucket.year}-${bucket.month}`, bucket);
  }
  for (const g of goals) {
    for (const c of g.checkins) {
      const d = new Date(c.date + 'T12:00:00');
      const bucket = index.get(`${d.getFullYear()}-${d.getMonth()}`);
      if (!bucket) continue;
      if (Number(g.target) > 0) {
        bucket.realizedPp += ((Number(c.realized) || 0) / Number(g.target)) * 100;
      }
      if (Number(g.estimatedCost) > 0) {
        bucket.savedPp += ((Number(c.spent) || 0) / Number(g.estimatedCost)) * 100;
      }
      bucket.savedMoney += Number(c.spent) || 0;
    }
  }
  return buckets;
}

/** Fraction of the goal's year that has already elapsed (0..1). */
export function yearElapsed(year: number, now = new Date()): number {
  const start = new Date(year, 0, 1).getTime();
  const end = new Date(year + 1, 0, 1).getTime();
  return Math.min(1, Math.max(0, (now.getTime() - start) / (end - start)));
}
