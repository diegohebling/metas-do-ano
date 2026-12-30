export interface Checkin {
  id: string;
  goalId: string;
  date: string; // YYYY-MM-DD
  realized: number; // amount realized in the period
  spent: number; // amount spent/invested in the period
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
  estimatedCost: number;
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

export const progressPct = (g: Goal) =>
  Number(g.target) > 0
    ? Math.min(100, (realizedTotal(g) / Number(g.target)) * 100)
    : 0;

/** Fraction of the goal's year that has already elapsed (0..1). */
export function yearElapsed(year: number, now = new Date()): number {
  const start = new Date(year, 0, 1).getTime();
  const end = new Date(year + 1, 0, 1).getTime();
  return Math.min(1, Math.max(0, (now.getTime() - start) / (end - start)));
}
