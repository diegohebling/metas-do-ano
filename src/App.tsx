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
import { CURRENCIES, convert, isCurrency, type CurrencyCode, type Rates } from './currency';
import { LANGS, STRINGS, isLang, type Lang, type Strings } from './i18n';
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

const LOCALES: Record<Lang, string> = { pt: 'pt-BR', en: 'en-US', pl: 'pl-PL', ru: 'ru-RU' };
let currentLang: Lang = 'pt';
const fmt = (n: number, digits = 2) =>
  (Number(n) || 0).toLocaleString(LOCALES[currentLang], { maximumFractionDigits: digits });
const fmtMoneyLocale = (n: number, currency: string) =>
  `${(Number(n) || 0).toLocaleString(LOCALES[currentLang], { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
const fmtDate = (iso: string | null) =>
  iso ? new Date(iso + 'T12:00:00').toLocaleDateString(LOCALES[currentLang]) : '';

function LangSelect({ lang, setLang, t }: { lang: Lang; setLang: (l: Lang) => void; t: Strings }) {
  return (
    <label>{t.language}{' '}
      <select aria-label={t.language} value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
        {LANGS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
      </select>
    </label>
  );
}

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

function GoogleLogin({ onLogin, t, lang, setLang }: { onLogin: (name: string) => void; t: Strings; lang: Lang; setLang: (l: Lang) => void }) {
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
              setError(e instanceof Error ? e.message : t.loginDenied);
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
      <h1>{t.appTitle}</h1>
      <p>{t.loginText}</p>
      <p><LangSelect lang={lang} setLang={setLang} t={t} /></p>
      <div ref={ref} />
      {error && <p className="error">{error}</p>}
    </main>
  );
}

function MonthlyChart({ goals, t }: { goals: Goal[]; t: Strings }) {
  // Rolling last 12 months: a check-in made today always appears,
  // even when saving in Dec 2026 for a 2027 goal. Both series are
  // percentage points of the goal, so they share one scale.
  const months = useMemo(() => monthlyBuckets(goals), [goals]);
  const max = Math.max(1, ...months.map((m) => Math.max(m.realizedPp, m.savedPp)));
  const labels = t.months;
  return (
    <section className="card">
      <h2>{t.chartTitle}</h2>
      <div className="chart">
        {months.map((m) => (
          <div
            className="bar-col"
            key={`${m.year}-${m.month}`}
            title={`${labels[m.month]}/${m.year}: ${t.realized} +${fmt(m.realizedPp)}%, ${t.saved} +${fmt(m.savedPp)}% (${fmt(m.savedMoney)})`}
          >
            <div className="bars">
              <div className="bar realized" style={{ height: `${(m.realizedPp / max) * 100}%` }} />
              <div className="bar spent" style={{ height: `${(m.savedPp / max) * 100}%` }} />
            </div>
            <span>{labels[m.month]}</span>
          </div>
        ))}
      </div>
      <p className="legend"><i className="dot realized" /> {t.realized} <i className="dot spent" /> {t.saved}</p>
    </section>
  );
}

function GoalCard({ goal, reload, t, displayCurrency, rates }: {
  goal: Goal; reload: () => Promise<void>; t: Strings;
  displayCurrency: CurrencyCode; rates: Rates | null;
}) {
  const [realized, setRealized] = useState<number | null>(null);
  const [spent, setSpent] = useState<number | null>(null);
  const [valid, setValid] = useState({ realized: true, spent: true });
  const [inputReset, setInputReset] = useState(0);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState({
    title: goal.title, category: goal.category, year: goal.year,
    target: goal.target as number | null, unit: goal.unit, unitLabel: goal.unitLabel,
    estimatedCost: goal.estimatedCost as number | null,
    currency: isCurrency(goal.currency) ? goal.currency : 'PLN',
    cadence: goal.cadence, notes: goal.notes,
  });
  const [editValid, setEditValid] = useState({ target: true, estimatedCost: true });
  const pct = progressPct(goal);
  const done = realizedTotal(goal);
  const spentSum = spentTotal(goal);
  const remaining = Math.max(0, goal.target - done);
  const elapsed = yearElapsed(goal.year) * 100;
  const pace = pct >= elapsed ? t.onPace : t.behind;
  const budgetPct = savedPct(goal);
  const goalCurrency = isCurrency(goal.currency) ? goal.currency : 'PLN';
  // Display conversion only; stored amounts stay in goal.currency.
  const showMoney = (amount: number) => {
    const converted = convert(amount, goalCurrency, displayCurrency, rates);
    return converted === null
      ? formatMoneyWithCurrency(amount, goal.currency)
      : fmtMoneyLocale(converted, displayCurrency);
  };
  const converted = displayCurrency !== goalCurrency && rates !== null;

  const addCheckin = async () => {
    if (!valid.realized || !valid.spent || (realized ?? 0) < 0 || (spent ?? 0) < 0) {
      setError(t.invalidValues);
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
      setError(e instanceof Error ? e.message : t.checkinError);
      return;
    }
    // Clear the inputs back to their natural empty state and remount
    // them (key change) so no typed text can linger after a check-in.
    setRealized(null);
    setSpent(null);
    setValid({ realized: true, spent: true });
    setInputReset((n) => n + 1);
    // Reload before finishing so bar, % and chart update right away.
    await reload();
  };

  const saveEdit = async () => {
    if (!editForm.title.trim() || !editValid.target || !editValid.estimatedCost ||
        editForm.target === null || editForm.target <= 0 ||
        (editForm.estimatedCost ?? 0) < 0 ||
        !Number.isInteger(editForm.year) || editForm.year < 2000 || editForm.year > 2100) {
      setError(t.checkValues);
      return;
    }
    setError('');
    try {
      // PUT updates fields in place; check-ins are kept untouched.
      await api.updateGoal(goal.id, {
        ...editForm,
        target: editForm.target,
        estimatedCost: editForm.estimatedCost ?? 0,
      } as Partial<Goal>);
    } catch (e) {
      setError(e instanceof Error ? e.message : t.checkinError);
      return;
    }
    setEditing(false);
    await reload();
  };

  return (
    <article className="card goal">
      <header>
        <div>
          <h3>{goal.title}</h3>
          <small>
            {goal.category} · {goal.year} · {goal.cadence === 'weekly' ? t.checkinWeekly : t.checkinMonthly}
          </small>
        </div>
        <strong className="pct">{fmt(pct)}%</strong>
      </header>

      <div className="progress" title={`${t.yearElapsed}: ${fmt(elapsed)}%`}>
        <div className="fill" style={{ width: `${pct}%` }} />
        <div className="elapsed" style={{ left: `${elapsed}%` }} />
      </div>

      <ul className="stats">
        {(goal.estimatedCost <= 0 || done > 0) && (
          <>
            <li>{t.realizedLabel}: <b>{fmt(done)} / {fmt(goal.target)} {goal.unitLabel}</b></li>
            <li>{t.remaining}: <b>{fmt(remaining)} {goal.unitLabel}</b></li>
          </>
        )}
        <li>{t.pace}: <b>{pace}</b> ({t.yearElapsed} {fmt(elapsed)}%)</li>
        <li>
          {t.savedLabel}:{' '}
          <b>{showMoney(spentSum)} / {showMoney(goal.estimatedCost)}</b>{' '}
          ({fmt(budgetPct)}% {t.ofGoal})
          {converted && (
            <small> · {t.original}: {formatMoneyWithCurrency(spentSum, goal.currency)} / {formatMoneyWithCurrency(goal.estimatedCost, goal.currency)}</small>
          )}
        </li>
        {goal.estimatedCost > 0 && (
          <li>
            {t.stillToSave}:{' '}
            <b>{showMoney(Math.max(0, goal.estimatedCost - spentSum))}</b>
            {converted && (
              <small> · {t.original}: {formatMoneyWithCurrency(Math.max(0, goal.estimatedCost - spentSum), goal.currency)}</small>
            )}
          </li>
        )}
      </ul>
      {goal.notes && <p className="notes">{goal.notes}</p>}

      <div className="checkin">
        <AmountInput
          key={`realized-${inputReset}`}
          value={realized}
          placeholder={t.realizedLabel}
          suffix={goal.unitLabel || undefined}
          ariaLabel={`${t.realizedLabel} (${goal.unitLabel || ''})`}
          onChange={(v, ok) => {
            setRealized(v);
            setValid((s) => ({ ...s, realized: ok }));
          }}
        />
        <AmountInput
          key={`spent-${inputReset}`}
          value={spent}
          money
          placeholder={t.savedLabel}
          suffix={goal.currency}
          ariaLabel={`${t.savedLabel} (${goal.currency})`}
          onChange={(v, ok) => {
            setSpent(v);
            setValid((s) => ({ ...s, spent: ok }));
          }}
        />
        <button onClick={addCheckin} disabled={!valid.realized || !valid.spent}>
          {t.checkin}
        </button>
        <button onClick={() => setEditing((v) => !v)}>{t.edit}</button>
        <button
          className="danger"
          onClick={async () => {
            if (confirm(t.confirmDelete(goal.title))) {
              await api.deleteGoal(goal.id);
              reload();
            }
          }}
        >
          {t.delete}
        </button>
      </div>
      {error && <p className="error">{error}</p>}

      {editing && (
        <div className="edit-goal">
          <input required placeholder={t.goalTitle} value={editForm.title}
            onChange={(e) => setEditForm({ ...editForm, title: e.target.value })} />
          <input placeholder={t.category} value={editForm.category}
            onChange={(e) => setEditForm({ ...editForm, category: e.target.value })} />
          <label>{t.year} <input type="text" inputMode="numeric" pattern="[0-9]*"
            value={editForm.year || ''}
            onChange={(e) => setEditForm({ ...editForm, year: Number(e.target.value.replace(/\D/g, '').slice(0, 4)) || 0 })} /></label>
          <label>{t.target}
            <AmountInput value={editForm.target} money={editForm.unit === 'value'}
              suffix={editForm.unit === 'percent' ? '%' : editForm.unitLabel || undefined}
              ariaLabel={t.target}
              onChange={(v, ok) => { setEditForm((f) => ({ ...f, target: v })); setEditValid((x) => ({ ...x, target: ok })); }} />
          </label>
          <label>{t.type}
            <select value={editForm.unit} onChange={(e) => setEditForm({ ...editForm, unit: e.target.value as Goal['unit'] })}>
              <option value="percent">{t.percentType}</option>
              <option value="value">{t.valueType}</option>
            </select>
          </label>
          <label>{t.unit} <input value={editForm.unitLabel}
            onChange={(e) => setEditForm({ ...editForm, unitLabel: e.target.value })} /></label>
          <label>{t.amountToSave}
            <AmountInput value={editForm.estimatedCost} money placeholder="0,00"
              suffix={editForm.currency} ariaLabel={t.amountToSave}
              onChange={(v, ok) => { setEditForm((f) => ({ ...f, estimatedCost: v })); setEditValid((x) => ({ ...x, estimatedCost: ok })); }} />
          </label>
          <label>{t.currency}
            <select value={editForm.currency} onChange={(e) => setEditForm({ ...editForm, currency: e.target.value as CurrencyCode })}>
              {CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
            </select>
          </label>
          <label>{t.checkinCadence}
            <select value={editForm.cadence} onChange={(e) => setEditForm({ ...editForm, cadence: e.target.value as Goal['cadence'] })}>
              <option value="monthly">{t.monthly}</option>
              <option value="weekly">{t.weekly}</option>
            </select>
          </label>
          <input placeholder={t.notes} value={editForm.notes}
            onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })} />
          <button onClick={saveEdit} disabled={!editValid.target || !editValid.estimatedCost}>{t.save}</button>
          <button onClick={() => setEditing(false)}>{t.cancel}</button>
        </div>
      )}

      {goal.checkins.length > 0 && (
        <ul className="history">
          {[...goal.checkins].reverse().slice(0, 5).map((c) => (
            <li key={c.id}>
              {c.date}: +{fmt(c.realized)} {goal.unitLabel}, +
              {showMoney(c.spent)} {t.saved}
              {converted && <small> ({formatMoneyWithCurrency(c.spent, goal.currency)})</small>}
              <button
                className="link"
                onClick={async () => {
                  await api.deleteCheckin(c.id);
                  reload();
                }}
              >
                {t.remove}
              </button>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

function NewGoal({ reload, t }: { reload: () => void; t: Strings }) {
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
          setError(t.checkValues);
          return;
        }
        setError('');
        await api.createGoal({
          ...form,
          target: form.target,
          estimatedCost: form.estimatedCost ?? 0,
        } as Partial<Goal>);
        setForm({
          title: '', category: '', year: form.year, target: 100, unit: 'percent',
          unitLabel: '%', estimatedCost: null, currency: form.currency,
          cadence: 'monthly', notes: '',
        });
        reload();
      }}
    >
      <h2>{t.newGoal}</h2>
      <input required placeholder={t.goalTitle} value={form.title}
        onChange={(e) => set('title', e.target.value)} />
      <input placeholder={t.category} value={form.category}
        onChange={(e) => set('category', e.target.value)} />
      <label>{t.year} <input type="text" inputMode="numeric" pattern="[0-9]*"
        value={form.year || ''}
        onChange={(e) =>
          set('year', Number(e.target.value.replace(/\D/g, '').slice(0, 4)) || 0)
        } /></label>
      <label>{t.target}
        <AmountInput
          value={form.target}
          money={form.unit === 'value'}
          suffix={form.unit === 'percent' ? '%' : form.unitLabel || undefined}
          ariaLabel={t.target}
          onChange={(v, ok) => {
            set('target', v);
            setValid((s) => ({ ...s, target: ok }));
          }}
        />
      </label>
      <label>{t.type}
        <select value={form.unit} onChange={(e) => set('unit', e.target.value)}>
          <option value="percent">{t.percentType}</option>
          <option value="value">{t.valueType}</option>
        </select>
      </label>
      <label>{t.unit} <input value={form.unitLabel}
        onChange={(e) => set('unitLabel', e.target.value)} /></label>
      <label>{t.amountToSave}
        <AmountInput
          value={form.estimatedCost}
          money
          placeholder="0,00"
          suffix={form.currency || undefined}
          ariaLabel={t.amountToSave}
          onChange={(v, ok) => {
            set('estimatedCost', v);
            setValid((s) => ({ ...s, estimatedCost: ok }));
          }}
        />
      </label>
      <label>{t.currency}
        <select value={form.currency} onChange={(e) => set('currency', e.target.value)}>
          {CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
        </select>
      </label>
      <label>{t.checkinCadence}
        <select value={form.cadence} onChange={(e) => set('cadence', e.target.value)}>
          <option value="monthly">{t.monthly}</option>
          <option value="weekly">{t.weekly}</option>
        </select>
      </label>
      <input placeholder={t.notes} value={form.notes}
        onChange={(e) => set('notes', e.target.value)} />
      {error && <p className="error">{error}</p>}
      <button type="submit" disabled={!valid.target || !valid.estimatedCost}>
        {t.addGoal}
      </button>
    </form>
  );
}

export default function App() {
  const [user, setUser] = useState<string | null>(getToken() ? 'sessão ativa' : null);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('todas');
  const [sort, setSort] = useState('progress');
  const [lang, setLangState] = useState<Lang>(() => {
    const saved = localStorage.getItem('metas-lang');
    return isLang(saved) ? saved : 'pt';
  });
  const t = STRINGS[lang];
  currentLang = lang;
  const setLang = (l: Lang) => {
    localStorage.setItem('metas-lang', l);
    setLangState(l);
  };
  const [displayCurrency, setDisplayCurrencyState] = useState<CurrencyCode>(() => {
    const saved = localStorage.getItem('metas-display-currency') || 'PLN';
    return isCurrency(saved) ? saved : 'PLN';
  });
  const setDisplayCurrency = (c: CurrencyCode) => {
    localStorage.setItem('metas-display-currency', c);
    setDisplayCurrencyState(c);
  };
  const [rates, setRates] = useState<Rates | null>(null);
  const [ratesError, setRatesError] = useState(false);
  useEffect(() => {
    if (!user) return;
    api.rates().then(setRates).catch(() => setRatesError(true));
  }, [user]);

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

  if (!user) return <GoogleLogin onLogin={setUser} t={t} lang={lang} setLang={setLang} />;

  const overall = goals.length
    ? goals.reduce((s, g) => s + progressPct(g), 0) / goals.length
    : 0;
  const year = goals[0]?.year ?? 2027;
  const elapsed = yearElapsed(year) * 100;

  return (
    <main className="layout">
      <header className="top">
        <h1>{t.appTitle}</h1>
        <div>
          <LangSelect lang={lang} setLang={setLang} t={t} />{' '}
          <span>{user === 'sessão ativa' ? t.sessionActive : user}</span>{' '}
          <button
            onClick={() => {
              setToken(null);
              setUser(null);
            }}
          >
            {t.signOut}
          </button>
        </div>
      </header>

      <section className="card summary">
        <h2>{t.overall}: {fmt(overall)}%</h2>
        <div className="progress big">
          <div className="fill" style={{ width: `${overall}%` }} />
          <div className="elapsed" style={{ left: `${elapsed}%` }} />
        </div>
        <p>
          {t.yearElapsedOf(year, fmt(elapsed))} ·{' '}
          {overall >= elapsed ? t.onPaceYear : t.behindYear}
        </p>
      </section>

      <section className="card rates">
        <label>{t.displayCurrency}{' '}
          <select aria-label={t.displayCurrency} value={displayCurrency}
            onChange={(e) => setDisplayCurrency(e.target.value as CurrencyCode)}>
            {CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
          </select>
        </label>
        {rates ? (
          <p>
            <b>{t.rateOfDay}:</b>{' '}
            1 EUR = {fmt(rates.plnPerUnit.EUR, 4)} PLN · 1 USD = {fmt(rates.plnPerUnit.USD, 4)} PLN ·{' '}
            1 BRL = {fmt(rates.plnPerUnit.BRL, 4)} PLN · 1 PLN = {fmt(rates.rates.BRL, 4)} BRL
            <br />
            <small>
              {t.rateSource(rates.source, rates.table, fmtDate(rates.date))}
              {rates.fallback ? ` · ${t.rateApprox}` : ''}. {t.convertedNote}
            </small>
          </p>
        ) : (
          <p><small>{ratesError ? t.ratesUnavailable : '…'}</small></p>
        )}
      </section>

      <MonthlyChart goals={goals} t={t} />

      <div className="toolbar">
        <input placeholder={t.search} value={search}
          onChange={(e) => setSearch(e.target.value)} />
        <select value={category} onChange={(e) => setCategory(e.target.value)}>
          {categories.map((c) => (
            <option key={c} value={c}>{c === 'todas' ? t.allCategories : c}</option>
          ))}
        </select>
        <select value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="progress">{t.sortProgress}</option>
          <option value="title">{t.sortTitle}</option>
          <option value="spent">{t.sortSaved}</option>
        </select>
      </div>

      <div className="grid">
        {visible.map((g) => (
          <GoalCard key={g.id} goal={g} reload={reload} t={t} displayCurrency={displayCurrency} rates={rates} />
        ))}
        {visible.length === 0 && (
          <p className="card">{t.noGoals(year)}</p>
        )}
      </div>

      <NewGoal reload={reload} t={t} />

      <section className="card tech">
        <h2>{t.tech}</h2>
        <ul>
          {t.techItems.map(([name, desc]) => (
            <li key={name}><b>{name}</b> — {desc}</li>
          ))}
        </ul>
      </section>
    </main>
  );
}
