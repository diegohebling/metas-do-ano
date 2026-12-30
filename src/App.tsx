import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, getToken, setToken } from './api';
import {
  type Goal,
  type Measure,
  isPercent,
  monthlyBuckets,
  progressPct,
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

function MeasureSelect({ value, onChange, t }: {
  value: Measure; onChange: (m: Measure) => void; t: Strings;
}) {
  return (
    <div className="measure-select" role="group" aria-label={t.measureIn}>
      <span>{t.measureIn}:</span>
      <button type="button" className={value === 'money' ? 'active' : ''}
        aria-pressed={value === 'money'} onClick={() => onChange('money')}>
        {t.measureMoney}
      </button>
      <button type="button" className={value === 'percent' ? 'active' : ''}
        aria-pressed={value === 'percent'} onClick={() => onChange('percent')}>
        {t.measurePercent}
      </button>
    </div>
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
  // even when saving in Dec 2026 for a 2027 goal. The series is
  // percentage points of each goal (guardado / valor a guardar).
  const months = useMemo(() => monthlyBuckets(goals), [goals]);
  const max = Math.max(1, ...months.map((m) => m.savedPp));
  const labels = t.months;
  return (
    <section className="card">
      <h2>{t.chartTitle2}</h2>
      <div className="chart">
        {months.map((m) => (
          <div
            className="bar-col"
            key={`${m.year}-${m.month}`}
            title={`${labels[m.month]}/${m.year}: +${fmt(m.savedPp)}%`}
          >
            <div className="bars">
              <div className="bar spent" style={{ height: `${(m.savedPp / max) * 100}%` }} />
            </div>
            <span>{labels[m.month]}</span>
          </div>
        ))}
      </div>
      <p className="legend"><i className="dot spent" /> {t.progressLabel} (%)</p>
    </section>
  );
}

function GoalCard({ goal, reload, t, displayCurrency, rates }: {
  goal: Goal; reload: () => Promise<void>; t: Strings;
  displayCurrency: CurrencyCode; rates: Rates | null;
}) {
  const [spent, setSpent] = useState<number | null>(null);
  const [valid, setValid] = useState(true);
  const [inputReset, setInputReset] = useState(0);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const percent = isPercent(goal);
  const [editForm, setEditForm] = useState({
    title: goal.title, year: goal.year,
    measure: (percent ? 'percent' : 'money') as Measure,
    estimatedCost: goal.estimatedCost as number | null,
    currency: isCurrency(goal.currency) ? goal.currency : 'PLN',
  });
  const [editValid, setEditValid] = useState(true);
  // Progress is always guardado / valor a guardar; target is 100%.
  const pct = progressPct(goal);
  const spentSum = spentTotal(goal);
  const elapsed = yearElapsed(goal.year) * 100;
  const pace = pct >= elapsed ? t.onPace : t.behind;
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
    if (!valid || (spent ?? 0) < 0) {
      setError(t.invalidValues);
      return;
    }
    setError('');
    try {
      await api.addCheckin(goal.id, {
        date: new Date().toISOString().slice(0, 10),
        spent: spent ?? 0,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : t.checkinError);
      return;
    }
    // Clear the input back to its natural empty state and remount it
    // (key change) so no typed text can linger after a check-in.
    setSpent(null);
    setValid(true);
    setInputReset((n) => n + 1);
    // Reload before finishing so bar, % and chart update right away.
    await reload();
  };

  const saveEdit = async () => {
    if (!editForm.title.trim() || !editValid ||
        (editForm.measure === 'money' &&
          (editForm.estimatedCost === null || editForm.estimatedCost <= 0)) ||
        !Number.isInteger(editForm.year) || editForm.year < 2000 || editForm.year > 2100) {
      setError(t.checkValues);
      return;
    }
    setError('');
    try {
      // PUT updates fields in place; check-ins are kept untouched.
      await api.updateGoal(goal.id, {
        title: editForm.title,
        year: editForm.year,
        measure: editForm.measure,
        // Keep the stored amount when switching to percent, so
        // switching back to money restores it.
        ...(editForm.measure === 'money'
          ? { estimatedCost: editForm.estimatedCost as number, currency: editForm.currency }
          : {}),
      });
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
          <small>{goal.year}</small>
        </div>
        <strong className="pct">{fmt(pct)}%</strong>
      </header>

      <div className="progress" title={`${t.yearElapsed}: ${fmt(elapsed)}%`}>
        <div className="fill" style={{ width: `${pct}%` }} />
        <div className="elapsed" style={{ left: `${elapsed}%` }} />
      </div>

      <ul className="stats">
        <li>{t.pace}: <b>{pace}</b> ({t.yearElapsed} {fmt(elapsed)}%)</li>
        {percent ? (
          <>
            <li>
              {t.progressLabel}: <b>{fmt(Math.min(100, spentSum))}% / 100%</b>
            </li>
            <li>
              {t.stillToGo}: <b>{fmt(Math.max(0, 100 - spentSum))}%</b>
            </li>
          </>
        ) : (
          <>
            <li>
              {t.savedLabel}:{' '}
              <b>{showMoney(spentSum)} / {showMoney(goal.estimatedCost)}</b>{' '}
              ({fmt(pct)}% {t.ofGoal})
              {converted && (
                <small> · {t.original}: {formatMoneyWithCurrency(spentSum, goal.currency)} / {formatMoneyWithCurrency(goal.estimatedCost, goal.currency)}</small>
              )}
            </li>
            <li>
              {t.stillToSave}:{' '}
              <b>{showMoney(Math.max(0, goal.estimatedCost - spentSum))}</b>
              {converted && (
                <small> · {t.original}: {formatMoneyWithCurrency(Math.max(0, goal.estimatedCost - spentSum), goal.currency)}</small>
              )}
            </li>
          </>
        )}
      </ul>

      <div className="checkin">
        <AmountInput
          key={`spent-${inputReset}`}
          value={spent}
          money={!percent}
          placeholder={percent ? t.progressLabel : t.savedLabel}
          suffix={percent ? '%' : goal.currency}
          ariaLabel={percent ? `${t.progressLabel} (%)` : `${t.savedLabel} (${goal.currency})`}
          onChange={(v, ok) => {
            setSpent(v);
            setValid(ok);
          }}
        />
        <button onClick={addCheckin} disabled={!valid}>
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
          <label>{t.year} <input type="text" inputMode="numeric" pattern="[0-9]*"
            value={editForm.year || ''}
            onChange={(e) => setEditForm({ ...editForm, year: Number(e.target.value.replace(/\D/g, '').slice(0, 4)) || 0 })} /></label>
          <MeasureSelect value={editForm.measure} t={t}
            onChange={(m) => setEditForm((f) => ({ ...f, measure: m }))} />
          {editForm.measure === 'money' ? (
            <>
              <label>{t.amountToSave}
                <AmountInput value={editForm.estimatedCost} money placeholder="0,00"
                  suffix={editForm.currency} ariaLabel={t.amountToSave}
                  onChange={(v, ok) => { setEditForm((f) => ({ ...f, estimatedCost: v })); setEditValid(ok); }} />
              </label>
              <label>{t.currency}
                <select value={editForm.currency} onChange={(e) => setEditForm({ ...editForm, currency: e.target.value as CurrencyCode })}>
                  {CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
                </select>
              </label>
            </>
          ) : (
            <p className="hint">{t.percentHint}</p>
          )}
          <button onClick={saveEdit} disabled={!editValid}>{t.save}</button>
          <button onClick={() => setEditing(false)}>{t.cancel}</button>
        </div>
      )}

      {goal.checkins.length > 0 && (
        <ul className="history">
          {[...goal.checkins].reverse().slice(0, 5).map((c) => (
            <li key={c.id}>
              {percent ? (
                <>{c.date}: +{fmt(c.spent)}% {t.advanced}</>
              ) : (
                <>{c.date}: +{showMoney(c.spent)} {t.saved}
                {converted && <small> ({formatMoneyWithCurrency(c.spent, goal.currency)})</small>}</>
              )}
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
    title: string; year: number; measure: Measure;
    estimatedCost: number | null; currency: string;
  }>({ title: '', year: 2027, measure: 'money', estimatedCost: null, currency: 'PLN' });
  const set = (k: string, v: string | number | null) =>
    setForm((f) => ({ ...f, [k]: v }));
  const [valid, setValid] = useState(true);
  const [error, setError] = useState('');

  return (
    <form
      className="card new-goal"
      onSubmit={async (e) => {
        e.preventDefault();
        if (
          !valid ||
          (form.measure === 'money' &&
            (form.estimatedCost === null || form.estimatedCost <= 0)) ||
          !Number.isInteger(form.year) ||
          form.year < 2000 ||
          form.year > 2100
        ) {
          setError(t.checkValues);
          return;
        }
        setError('');
        await api.createGoal({
          title: form.title,
          year: form.year,
          measure: form.measure,
          ...(form.measure === 'money'
            ? { estimatedCost: form.estimatedCost as number, currency: form.currency }
            : {}),
        });
        setForm({ title: '', year: form.year, measure: form.measure, estimatedCost: null, currency: form.currency });
        reload();
      }}
    >
      <h2>{t.newGoal}</h2>
      <input required placeholder={t.goalTitle} value={form.title}
        onChange={(e) => set('title', e.target.value)} />
      <label>{t.year} <input type="text" inputMode="numeric" pattern="[0-9]*"
        value={form.year || ''}
        onChange={(e) =>
          set('year', Number(e.target.value.replace(/\D/g, '').slice(0, 4)) || 0)
        } /></label>
      <MeasureSelect value={form.measure} t={t}
        onChange={(m) => setForm((f) => ({ ...f, measure: m }))} />
      {form.measure === 'money' ? (
        <>
          <label>{t.amountToSave}
            <AmountInput
              value={form.estimatedCost}
              money
              placeholder="0,00"
              suffix={form.currency || undefined}
              ariaLabel={t.amountToSave}
              onChange={(v, ok) => {
                set('estimatedCost', v);
                setValid(ok);
              }}
            />
          </label>
          <label>{t.currency}
            <select value={form.currency} onChange={(e) => set('currency', e.target.value)}>
              {CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
            </select>
          </label>
        </>
      ) : (
        <p className="hint">{t.percentHint}</p>
      )}
      {error && <p className="error">{error}</p>}
      <button type="submit" disabled={!valid}>
        {t.addGoal}
      </button>
    </form>
  );
}

export default function App() {
  const [user, setUser] = useState<string | null>(getToken() ? 'sessão ativa' : null);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [search, setSearch] = useState('');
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

  const visible = useMemo(() => {
    const list = goals.filter((g) =>
      g.title.toLowerCase().includes(search.toLowerCase()),
    );
    return list.sort((a, b) =>
      sort === 'title'
        ? a.title.localeCompare(b.title)
        : sort === 'spent'
          ? spentTotal(b) - spentTotal(a)
          : progressPct(b) - progressPct(a),
    );
  }, [goals, search, sort]);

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
