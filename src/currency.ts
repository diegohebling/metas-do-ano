// Currency display + conversion (BRL / PLN / EUR / USD).
//
// Rates come from the Worker (/api/rates), which fetches the NBP
// (Polish central bank) table A daily mid rates, like Bolso Claro,
// with Frankfurter (ECB) as backup. `rates[c]` = units of currency c
// per 1 PLN. Stored goal amounts are NEVER changed; conversion is
// display-only: convert(v, from, to) = v / rates[from] * rates[to].

export const CURRENCIES = [
  { code: 'PLN', label: 'PLN — złoty', symbol: 'zł' },
  { code: 'BRL', label: 'BRL — real', symbol: 'R$' },
  { code: 'EUR', label: 'EUR — euro', symbol: '€' },
  { code: 'USD', label: 'USD — dólar', symbol: 'US$' },
] as const;

export type CurrencyCode = (typeof CURRENCIES)[number]['code'];

export const isCurrency = (c: string): c is CurrencyCode =>
  CURRENCIES.some((x) => x.code === c);

export interface Rates {
  base: 'PLN';
  /** Units of each currency per 1 PLN. */
  rates: Record<CurrencyCode, number>;
  /** PLN per 1 unit of each currency (the quoted daily rate). */
  plnPerUnit: Record<CurrencyCode, number>;
  date: string | null; // rate date, YYYY-MM-DD
  source: string;
  table: string | null;
  fetchedAt: string;
  fallback: boolean;
}

/** Convert an amount between currencies; null when rates are missing. */
export function convert(
  amount: number,
  from: string,
  to: string,
  rates: Rates | null,
): number | null {
  if (!rates || !isCurrency(from) || !isCurrency(to)) return null;
  if (from === to) return amount;
  const rf = rates.rates[from];
  const rt = rates.rates[to];
  if (!rf || !rt) return null;
  return (amount / rf) * rt;
}
