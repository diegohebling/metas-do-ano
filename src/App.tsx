import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, getToken, setToken } from './api';
import {
  type Goal,
  monthlyBuckets,
  progressPct,
  realizedTotal,
  savedPct,
  spentTotal,
  yearElapsed,
} from './types';
import {
  formatAmountForInput,
  formatAmountWhileTyping,
  formatMoneyWithCurrency,
  isValidAmountText,
  parseAmount,
} from './amount';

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
  (Number(n) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 });

/**
 * Monetary / numeric input: decimal keypad on mobile, thousands grouped
 * while typing ("100.000"), full money format on blur ("100.000,00"),
 * accepts "," or "." as decimal separator, value is always a number
 * (or null when empty/invalid), never a string.
 */
function AmountInput({
  value,
  onChange,
  placeholder,
  suffix,
  money = false,
  ariaLabel,
}: {
  value: number | null;
  onChange: (v: number | null, valid: boolean) => void;
  placeholder?: string;
  suffix?: string;
  money?: boolean;
  ariaLabel?: string;
}) {
  const [text, setText] = useState(() =>
    value === null ? '' : formatAmountForInput(value, money),
  );
  const [focused, setFocused] = useState(false);
  const invalid = !isValidAmountText(text);

  useEffect(() => {
    if (!focused) setText(value === null ? '' : formatAmountForInput(value, money));
  }, [value, money, focused]);

  return (
    <span className="amount-input">
      <input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        aria-label={ariaLabel || placeholder}
        aria-invalid={invalid}
        className={invalid ? 'invalid' : undefined}
        placeholder={placeholder}
        value={text}
        onFocus={() => setFocused(true)}
        onChange={(e) => {
          const formatted = formatAmountWhileTyping(e.target.value, text);
          setText(formatted);
          onChange(parseAmount(formatted), isValidAmountText(formatted));
        }}
        onBlur={() => {
          setFocused(false);
          const parsed = parseAmount(text);
          setText(parsed === null ? '' : formatAmountForInput(parsed, money));
          onChange(parsed, true);
        }}
      />
      {suffix && <span className="amount-suffix">{suffix}</span>}
    </span>
  );
}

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

function MonthlyChart({ goals }: { goals: Goal[] }) {
  // Rolling last 12 months: a check-in made today always appears,
  // even when saving in Dec 2026 for a 2027 goal. Both series are
  // percentage points of the goal, so they share one scale.
  const months = useMemo(() => monthlyBuckets(goals), [goals]);
  const max = Math.max(1, ...months.map((m) => Math.max(m.realizedPp, m.savedPp)));
  const labels = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  return (
    <section className="card">
      <h2>Realizado × guardado por mês (últimos 12 meses)</h2>
      <div className="chart">
        {months.map((m) => (
          <div
            className="bar-col"
            key={`${m.year}-${m.month}`}
            title={`${labels[m.month]}/${m.year}: realizado +${fmt(m.realizedPp)}%, guardado +${fmt(m.savedPp)}% (${fmt(m.savedMoney)})`}
          >
            <div className="bars">
              <div className="bar realized" style={{ height: `${(m.realizedPp / max) * 100}%` }} />
              <div className="bar spent" style={{ height: `${(m.savedPp / max) * 100}%` }} />
            </div>
            <span>{labels[m.month]}</span>
          </div>
        ))}
      </div>
      <p className="legend"><i className="dot realized" /> realizado <i className="dot spent" /> guardado</p>
    </section>
  );
}

function GoalCard({ goal, reload }: { goal: Goal; reload: () => Promise<void> }) {
  const [realized, setRealized] = useState<number | null>(null);
  const [spent, setSpent] = useState<number | null>(null);
  const [valid, setValid] = useState({ realized: true, spent: true });
  const [error, setError] = useState('');
  const pct = progressPct(goal);
  const done = realizedTotal(goal);
  const spentSum = spentTotal(goal);
  const remaining = Math.max(0, goal.target - done);
  const elapsed = yearElapsed(goal.year) * 100;
  const pace = pct >= elapsed ? 'no ritmo ✅' : 'atrás do ritmo ⚠️';
  const budgetPct = savedPct(goal);

  const addCheckin = async () => {
    if (!valid.realized || !valid.spent || (realized ?? 0) < 0 || (spent ?? 0) < 0) {
      setError('Use valores válidos, maiores ou iguais a zero (ex.: 1.234,56).');
      return;
    }
    setError('');
    try {
      await api.addCheckin(goal.id, {
        date: new Date().toISOString().slice(0, 10),
        realized: realized ?? 0,
        spent: spent ?? 0,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não consegui salvar o check-in.');
      return;
    }
    setRealized(null);
    setSpent(null);
    // Reload before finishing so bar, % and chart update right away.
    await reload();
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
        {(goal.estimatedCost <= 0 || done > 0) && (
          <>
            <li>Realizado: <b>{fmt(done)} / {fmt(goal.target)} {goal.unitLabel}</b></li>
            <li>Falta: <b>{fmt(remaining)} {goal.unitLabel}</b></li>
          </>
        )}
        <li>Ritmo: <b>{pace}</b> (ano decorrido {fmt(elapsed)}%)</li>
        <li>
          Guardado:{' '}
          <b>
            {formatMoneyWithCurrency(spentSum, goal.currency)} /{' '}
            {formatMoneyWithCurrency(goal.estimatedCost, goal.currency)}
          </b>{' '}
          ({fmt(budgetPct)}% da meta)
        </li>
        {goal.estimatedCost > 0 && (
          <li>
            Falta guardar:{' '}
            <b>
              {formatMoneyWithCurrency(
                Math.max(0, goal.estimatedCost - spentSum),
                goal.currency,
              )}
            </b>
          </li>
        )}
      </ul>
      {goal.notes && <p className="notes">{goal.notes}</p>}

      <div className="checkin">
        <AmountInput
          value={realized}
          placeholder="Realizado"
          suffix={goal.unitLabel || undefined}
          ariaLabel={`Realizado (${goal.unitLabel || 'valor'})`}
          onChange={(v, ok) => {
            setRealized(v);
            setValid((s) => ({ ...s, realized: ok }));
          }}
        />
        <AmountInput
          value={spent}
          money
          placeholder="Guardado"
          suffix={goal.currency}
          ariaLabel={`Guardado (${goal.currency})`}
          onChange={(v, ok) => {
            setSpent(v);
            setValid((s) => ({ ...s, spent: ok }));
          }}
        />
        <button onClick={addCheckin} disabled={!valid.realized || !valid.spent}>
          Check-in
        </button>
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
      {error && <p className="error">{error}</p>}

      {goal.checkins.length > 0 && (
        <ul className="history">
          {[...goal.checkins].reverse().slice(0, 5).map((c) => (
            <li key={c.id}>
              {c.date}: +{fmt(c.realized)} {goal.unitLabel}, +
              {formatMoneyWithCurrency(c.spent, goal.currency)} guardado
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
  const [form, setForm] = useState<{
    title: string; category: string; year: number; target: number | null;
    unit: string; unitLabel: string; estimatedCost: number | null;
    currency: string; cadence: string; notes: string;
  }>({
    title: '', category: '', year: 2027, target: 100, unit: 'percent',
    unitLabel: '%', estimatedCost: null, currency: 'PLN', cadence: 'monthly', notes: '',
  });
  const set = (k: string, v: string | number | null) =>
    setForm((f) => ({ ...f, [k]: v }));
  const [valid, setValid] = useState({ target: true, estimatedCost: true });
  const [error, setError] = useState('');

  return (
    <form
      className="card new-goal"
      onSubmit={async (e) => {
        e.preventDefault();
        if (
          !valid.target ||
          !valid.estimatedCost ||
          form.target === null ||
          form.target <= 0 ||
          (form.estimatedCost ?? 0) < 0 ||
          !Number.isInteger(form.year) ||
          form.year < 2000 ||
          form.year > 2100
        ) {
          setError(
            'Confira os valores: alvo maior que zero, valor a guardar maior ou igual a zero (ex.: 100.000,00).',
          );
          return;
        }
        setError('');
        await api.createGoal({
          ...form,
          target: form.target,
          estimatedCost: form.estimatedCost ?? 0,
        } as Partial<Goal>);
        setForm({ ...form, title: '', notes: '' });
        reload();
      }}
    >
      <h2>Nova meta</h2>
      <input required placeholder="Título da meta" value={form.title}
        onChange={(e) => set('title', e.target.value)} />
      <input placeholder="Categoria" value={form.category}
        onChange={(e) => set('category', e.target.value)} />
      <label>Ano <input type="text" inputMode="numeric" pattern="[0-9]*"
        value={form.year || ''}
        onChange={(e) =>
          set('year', Number(e.target.value.replace(/\D/g, '').slice(0, 4)) || 0)
        } /></label>
      <label>Alvo
        <AmountInput
          value={form.target}
          money={form.unit === 'value'}
          suffix={form.unit === 'percent' ? '%' : form.unitLabel || undefined}
          ariaLabel="Alvo"
          onChange={(v, ok) => {
            set('target', v);
            setValid((s) => ({ ...s, target: ok }));
          }}
        />
      </label>
      <label>Tipo
        <select value={form.unit} onChange={(e) => set('unit', e.target.value)}>
          <option value="percent">Percentual (%)</option>
          <option value="value">Valor real</option>
        </select>
      </label>
      <label>Unidade <input value={form.unitLabel}
        onChange={(e) => set('unitLabel', e.target.value)} /></label>
      <label>Valor a guardar
        <AmountInput
          value={form.estimatedCost}
          money
          placeholder="0,00"
          suffix={form.currency || undefined}
          ariaLabel="Valor a guardar"
          onChange={(v, ok) => {
            set('estimatedCost', v);
            setValid((s) => ({ ...s, estimatedCost: ok }));
          }}
        />
      </label>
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
      {error && <p className="error">{error}</p>}
      <button type="submit" disabled={!valid.target || !valid.estimatedCost}>
        Adicionar meta
      </button>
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

      <MonthlyChart goals={goals} />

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
