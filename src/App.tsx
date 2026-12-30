import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, getToken, setToken } from './api';
import {
  type Goal,
  progressPct,
  realizedTotal,
  spentTotal,
  yearElapsed,
} from './types';

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (o: object) => void;
          renderButton: (el: HTMLElement, o: object) => void;
        };
      };
    };
  }
}

const fmt = (n: number) =>
  n.toLocaleString('pt-BR', { maximumFractionDigits: 2 });

function GoogleLogin({ onLogin }: { onLogin: (name: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { googleClientId } = await api.config();
      const start = () => {
        if (cancelled || !window.google || !ref.current) return;
        window.google.accounts.id.initialize({
          client_id: googleClientId,
          callback: async (resp: { credential: string }) => {
            try {
              const session = await api.loginGoogle(resp.credential);
              setToken(session.token);
              onLogin(session.name);
            } catch (e) {
              setError(e instanceof Error ? e.message : 'Login recusado');
            }
          },
        });
        window.google.accounts.id.renderButton(ref.current, {
          theme: 'outline',
          size: 'large',
          text: 'signin_with',
        });
      };
      if (window.google) start();
      else {
        const t = setInterval(() => {
          if (window.google) {
            clearInterval(t);
            start();
          }
        }, 200);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [onLogin]);

  return (
    <main className="login">
      <h1>🎯 Metas do Ano</h1>
      <p>Quadro protegido. Entre com uma conta Google autorizada.</p>
      <div ref={ref} />
      {error && <p className="error">{error}</p>}
    </main>
  );
}

function MonthlyChart({ goals, year }: { goals: Goal[]; year: number }) {
  const months = useMemo(() => {
    const buckets = Array.from({ length: 12 }, () => ({ realized: 0, spent: 0 }));
    for (const g of goals) {
      for (const c of g.checkins) {
        const d = new Date(c.date + 'T12:00:00');
        if (d.getFullYear() === year) {
          buckets[d.getMonth()].realized += c.realized;
          buckets[d.getMonth()].spent += c.spent;
        }
      }
    }
    return buckets;
  }, [goals, year]);
  const max = Math.max(1, ...months.map((m) => Math.max(m.realized, m.spent)));
  const labels = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  return (
    <section className="card">
      <h2>Realizado × guardado por mês ({year})</h2>
      <div className="chart">
        {months.map((m, i) => (
          <div className="bar-col" key={i} title={`${labels[i]}: realizado ${fmt(m.realized)}, guardado ${fmt(m.spent)}`}>
            <div className="bars">
              <div className="bar realized" style={{ height: `${(m.realized / max) * 100}%` }} />
              <div className="bar spent" style={{ height: `${(m.spent / max) * 100}%` }} />
            </div>
            <span>{labels[i]}</span>
          </div>
        ))}
      </div>
      <p className="legend"><i className="dot realized" /> realizado <i className="dot spent" /> guardado</p>
    </section>
  );
}

function GoalCard({ goal, reload }: { goal: Goal; reload: () => void }) {
  const [realized, setRealized] = useState('');
  const [spent, setSpent] = useState('');
  const pct = progressPct(goal);
  const done = realizedTotal(goal);
  const spentSum = spentTotal(goal);
  const remaining = Math.max(0, goal.target - done);
  const elapsed = yearElapsed(goal.year) * 100;
  const pace = pct >= elapsed ? 'no ritmo ✅' : 'atrás do ritmo ⚠️';
  const budgetPct =
    goal.estimatedCost > 0 ? Math.min(100, (spentSum / goal.estimatedCost) * 100) : 0;

  const addCheckin = async () => {
    await api.addCheckin(goal.id, {
      date: new Date().toISOString().slice(0, 10),
      realized: Number(realized) || 0,
      spent: Number(spent) || 0,
    });
    setRealized('');
    setSpent('');
    reload();
  };

  return (
    <article className="card goal">
      <header>
        <div>
          <h3>{goal.title}</h3>
          <small>
            {goal.category} · {goal.year} · check-in {goal.cadence === 'weekly' ? 'semanal' : 'mensal'}
          </small>
        </div>
        <strong className="pct">{fmt(pct)}%</strong>
      </header>

      <div className="progress" title={`Ano decorrido: ${fmt(elapsed)}%`}>
        <div className="fill" style={{ width: `${pct}%` }} />
        <div className="elapsed" style={{ left: `${elapsed}%` }} />
      </div>

      <ul className="stats">
        <li>Realizado: <b>{fmt(done)} / {fmt(goal.target)} {goal.unitLabel}</b></li>
        <li>Falta: <b>{fmt(remaining)} {goal.unitLabel}</b></li>
        <li>Ritmo: <b>{pace}</b> (ano decorrido {fmt(elapsed)}%)</li>
        <li>
          Guardado: <b>{fmt(spentSum)} / {fmt(goal.estimatedCost)} {goal.currency}</b>{' '}
          ({fmt(budgetPct)}% da meta)
        </li>
        {goal.estimatedCost > 0 && (
          <li>Falta guardar: <b>{fmt(Math.max(0, goal.estimatedCost - spentSum))} {goal.currency}</b></li>
        )}
      </ul>
      {goal.notes && <p className="notes">{goal.notes}</p>}

      <div className="checkin">
        <input
          type="number" placeholder={`Realizado (${goal.unitLabel || 'valor'})`}
          value={realized} onChange={(e) => setRealized(e.target.value)}
        />
        <input
          type="number" placeholder={`Guardado (${goal.currency})`}
          value={spent} onChange={(e) => setSpent(e.target.value)}
        />
        <button onClick={addCheckin}>Check-in</button>
        <button
          className="danger"
          onClick={async () => {
            if (confirm(`Excluir a meta "${goal.title}"?`)) {
              await api.deleteGoal(goal.id);
              reload();
            }
          }}
        >
          Excluir
        </button>
      </div>

      {goal.checkins.length > 0 && (
        <ul className="history">
          {[...goal.checkins].reverse().slice(0, 5).map((c) => (
            <li key={c.id}>
              {c.date}: +{fmt(c.realized)} {goal.unitLabel}, +{fmt(c.spent)} {goal.currency} guardado
              <button
                className="link"
                onClick={async () => {
                  await api.deleteCheckin(c.id);
                  reload();
                }}
              >
                remover
              </button>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

function NewGoal({ reload }: { reload: () => void }) {
  const [form, setForm] = useState({
    title: '', category: '', year: 2027, target: 100, unit: 'percent',
    unitLabel: '%', estimatedCost: 0, currency: 'PLN', cadence: 'monthly', notes: '',
  });
  const set = (k: string, v: string | number) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <form
      className="card new-goal"
      onSubmit={async (e) => {
        e.preventDefault();
        await api.createGoal(form as Partial<Goal>);
        setForm({ ...form, title: '', notes: '' });
        reload();
      }}
    >
      <h2>Nova meta</h2>
      <input required placeholder="Título da meta" value={form.title}
        onChange={(e) => set('title', e.target.value)} />
      <input placeholder="Categoria" value={form.category}
        onChange={(e) => set('category', e.target.value)} />
      <label>Ano <input type="number" value={form.year}
        onChange={(e) => set('year', Number(e.target.value))} /></label>
      <label>Alvo <input type="number" value={form.target}
        onChange={(e) => set('target', Number(e.target.value))} /></label>
      <label>Tipo
        <select value={form.unit} onChange={(e) => set('unit', e.target.value)}>
          <option value="percent">Percentual (%)</option>
          <option value="value">Valor real</option>
        </select>
      </label>
      <label>Unidade <input value={form.unitLabel}
        onChange={(e) => set('unitLabel', e.target.value)} /></label>
      <label>Valor a guardar <input type="number" value={form.estimatedCost}
        onChange={(e) => set('estimatedCost', Number(e.target.value))} /></label>
      <label>Moeda <input value={form.currency}
        onChange={(e) => set('currency', e.target.value)} /></label>
      <label>Check-in
        <select value={form.cadence} onChange={(e) => set('cadence', e.target.value)}>
          <option value="monthly">Mensal</option>
          <option value="weekly">Semanal</option>
        </select>
      </label>
      <input placeholder="Notas (opcional)" value={form.notes}
        onChange={(e) => set('notes', e.target.value)} />
      <button type="submit">Adicionar meta</button>
    </form>
  );
}

const TECH = [
  ['React', 'Interface do quadro de metas'],
  ['TypeScript', 'Tipos em todo o frontend'],
  ['Node.js REST API', 'Express: metas, check-ins e autenticação'],
  ['Python / FastAPI', 'Padrão de arquitetura da API (recursos, validação)'],
  ['SQL', 'Modelo relacional goals/checkins com chaves'],
  ['Google Sign-In', 'Login seguro com lista de e-mails autorizados'],
];

export default function App() {
  const [user, setUser] = useState<string | null>(getToken() ? 'sessão ativa' : null);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('todas');
  const [sort, setSort] = useState('progress');

  const reload = useCallback(async () => {
    try {
      const { goals } = await api.listGoals();
      setGoals(goals);
    } catch {
      setToken(null);
      setUser(null);
    }
  }, []);

  useEffect(() => {
    if (user) reload();
  }, [user, reload]);

  const categories = useMemo(
    () => ['todas', ...new Set(goals.map((g) => g.category))],
    [goals],
  );
  const visible = useMemo(() => {
    const list = goals.filter(
      (g) =>
        (category === 'todas' || g.category === category) &&
        g.title.toLowerCase().includes(search.toLowerCase()),
    );
    return list.sort((a, b) =>
      sort === 'title'
        ? a.title.localeCompare(b.title)
        : sort === 'spent'
          ? spentTotal(b) - spentTotal(a)
          : progressPct(b) - progressPct(a),
    );
  }, [goals, search, category, sort]);

  if (!user) return <GoogleLogin onLogin={setUser} />;

  const overall = goals.length
    ? goals.reduce((s, g) => s + progressPct(g), 0) / goals.length
    : 0;
  const year = goals[0]?.year ?? 2027;
  const elapsed = yearElapsed(year) * 100;

  return (
    <main className="layout">
      <header className="top">
        <h1>🎯 Metas do Ano</h1>
        <div>
          <span>{user}</span>{' '}
          <button
            onClick={() => {
              setToken(null);
              setUser(null);
            }}
          >
            Sair
          </button>
        </div>
      </header>

      <section className="card summary">
        <h2>Progresso geral: {fmt(overall)}%</h2>
        <div className="progress big">
          <div className="fill" style={{ width: `${overall}%` }} />
          <div className="elapsed" style={{ left: `${elapsed}%` }} />
        </div>
        <p>
          Ano de {year} decorrido: {fmt(elapsed)}% ·{' '}
          {overall >= elapsed ? 'você está no ritmo ✅' : 'abaixo do ritmo do ano ⚠️'}
        </p>
      </section>

      <MonthlyChart goals={goals} year={year} />

      <div className="toolbar">
        <input placeholder="Buscar meta…" value={search}
          onChange={(e) => setSearch(e.target.value)} />
        <select value={category} onChange={(e) => setCategory(e.target.value)}>
          {categories.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        <select value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="progress">Ordenar: progresso</option>
          <option value="title">Ordenar: título</option>
          <option value="spent">Ordenar: guardado</option>
        </select>
      </div>

      <div className="grid">
        {visible.map((g) => (
          <GoalCard key={g.id} goal={g} reload={reload} />
        ))}
        {visible.length === 0 && (
          <p className="card">Nenhuma meta ainda. Crie a primeira para {year} 👇</p>
        )}
      </div>

      <NewGoal reload={reload} />

      <section className="card tech">
        <h2>Tecnologias</h2>
        <ul>
          {TECH.map(([name, desc]) => (
            <li key={name}><b>{name}</b> — {desc}</li>
          ))}
        </ul>
      </section>
    </main>
  );
}
