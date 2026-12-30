import type { Goal } from './types';
import type { Rates } from './currency';

const TOKEN_KEY = 'metas-session';

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t: string | null) =>
  t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY);

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}),
      ...init.headers,
    },
  });
  if (!r.ok) {
    const body = await r.json().catch(() => ({}));
    throw new Error(body.error || `HTTP ${r.status}`);
  }
  return r.json();
}

export const api = {
  config: () => call<{ googleClientId: string }>('/api/auth/config'),
  loginGoogle: (credential: string) =>
    call<{ token: string; email: string; name: string }>('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({ credential }),
    }),
  listGoals: () => call<{ goals: Goal[] }>('/api/goals'),
  rates: () => call<Rates>('/api/rates'),
  createGoal: (data: Partial<Goal>) =>
    call<{ goal: Goal }>('/api/goals', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateGoal: (id: string, data: Partial<Goal>) =>
    call<{ goal: Goal }>(`/api/goals/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  deleteGoal: (id: string) =>
    call<{ ok: boolean }>(`/api/goals/${id}`, { method: 'DELETE' }),
  addCheckin: (
    goalId: string,
    data: { date: string; realized: number; spent: number; note?: string },
  ) =>
    call(`/api/goals/${goalId}/checkins`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  deleteCheckin: (id: string) =>
    call<{ ok: boolean }>(`/api/checkins/${id}`, { method: 'DELETE' }),
};
