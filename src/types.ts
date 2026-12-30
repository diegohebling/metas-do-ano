// Goal model (Diego, 2026-12-30): title, year and how it is measured.
// Money goals: amount to save + currency, check-ins are money saved,
// progress = saved / amount-to-save. Percent goals (e.g. learning a
// language): no amount/currency, check-ins are percentage points of
// progress, summing toward 100%. Legacy records have no `measure`
// and are money goals; removed legacy fields are stripped on read.

export interface Checkin {
  id: string;
  goalId: string;
  date: string; // YYYY-MM-DD
  spent: number; // money saved, or percentage points advanced
}

export type Measure = 'money' | 'percent';

export interface Goal {
  id: string;
  title: string;
  year: number;
  measure: Measure;
  estimatedCost: number; // valor a guardar (money goals only)
  currency: string;
  createdAt: string;
  checkins: Checkin[];
}

// Number() coercion guards against legacy records stored as strings.
export const spentTotal = (g: Goal) =>
  g.checkins.reduce((sum, c) => sum + (Number(c.spent) || 0), 0);

export const isPercent = (g: Goal) => g.measure === 'percent';

/** Progress capped at 100 (%): money = guardado / valor a guardar;
 * percent = percentage points advanced, summed directly. */
export const progressPct = (g: Goal) =>
  isPercent(g)
    ? Math.min(100, spentTotal(g))
    : Number(g.estimatedCost) > 0
      ? Math.min(100, (spentTotal(g) / Number(g.estimatedCost)) * 100)
      : 0;

export interface MonthBucket {
  year: number;
  month: number; // 0..11
  /** Percentage points of goal progress added by money saved. */
  savedPp: number;
  /** Raw money saved in the month, summed across goals. */
  savedMoney: number;
}

/**
 * Rolling last-12-months buckets ending in the current month, so a
 * check-in made today always lands on the chart (a Dec 2026 saving
 * for a 2027 goal shows in "dez", not filtered out by the goal year).
 * The series is percentage points of each goal (guardado / valor a
 * guardar), so goals of different sizes share one scale.
 */
export function monthlyBuckets(goals: Goal[], now = new Date()): MonthBucket[] {
  const buckets: MonthBucket[] = [];
  const index = new Map<string, MonthBucket>();
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const bucket: MonthBucket = {
      year: d.getFullYear(),
      month: d.getMonth(),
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
      if (isPercent(g)) {
        bucket.savedPp += Number(c.spent) || 0;
      } else {
        if (Number(g.estimatedCost) > 0) {
          bucket.savedPp += ((Number(c.spent) || 0) / Number(g.estimatedCost)) * 100;
        }
        bucket.savedMoney += Number(c.spent) || 0;
      }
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
