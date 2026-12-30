// Monetary / numeric amount parsing and formatting (pt-BR).
//
// Display format: thousands grouped with ".", decimals after "," —
// e.g. 100000 -> "100.000,00". Input accepts "," or "." as the decimal
// separator ("1,50" and "1.50" both mean 1.5), grouped thousands
// ("100.000,00", "100.000") and plain digits ("100000").
// Values are always handled as numbers, never as strings.

const THOUSANDS_RE = /^\d{1,3}(\.\d{3})+(,\d*)?$/;

/** Parse user-typed text into a number. Returns null when empty/invalid. */
export function parseAmount(raw: string): number | null {
  const s = raw.replace(/[^\d.,-]/g, '').trim();
  if (!s || s === '-' || s === '.' || s === ',') return null;
  if (s.startsWith('-')) return null; // amounts are >= 0

  let normalized: string;
  if (THOUSANDS_RE.test(s)) {
    // 100.000 or 100.000,50 — dots are thousand separators.
    normalized = s.replace(/\./g, '').replace(',', '.');
  } else if (s.includes(',') && s.includes('.')) {
    // Both present: the last separator is the decimal one.
    const decimalIsComma = s.lastIndexOf(',') > s.lastIndexOf('.');
    normalized = decimalIsComma
      ? s.replace(/\./g, '').replace(',', '.')
      : s.replace(/,/g, '');
  } else if (s.includes(',')) {
    const parts = s.split(',');
    normalized =
      parts.length > 2
        ? parts.slice(0, -1).join('') + '.' + parts[parts.length - 1]
        : s.replace(',', '.');
  } else if (s.includes('.')) {
    const parts = s.split('.');
    normalized =
      parts.length > 2
        ? parts.slice(0, -1).join('') + '.' + parts[parts.length - 1]
        : s; // single dot = decimal point (1.50)
  } else {
    normalized = s;
  }

  const n = Number(normalized);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** True when the text is a valid non-negative amount (or empty). */
export function isValidAmountText(raw: string): boolean {
  return raw.trim() === '' || parseAmount(raw) !== null;
}

const groupInt = (digits: string) =>
  digits.replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/**
 * Format while typing: group the integer part with "." and keep the
 * decimal part (after "," or a decimal ".") as typed, up to 2 digits.
 */
export function formatAmountWhileTyping(raw: string, prevText = ''): string {
  const s = raw.replace(/[^\d.,]/g, '');
  if (!s) return '';

  // Deleting from a grouped integer ("100.000" -> backspace): regroup
  // the remaining digits instead of reading the dot as a decimal point.
  if (
    prevText &&
    raw.length < prevText.length &&
    THOUSANDS_RE.test(prevText) &&
    !prevText.includes(',')
  ) {
    return groupInt(s.replace(/[.,]/g, '') || '0');
  }

  let intPart = s;
  let decPart: string | null = null;

  // Digits appended to an already-grouped integer ("1.000" + "0"):
  // dots are thousand separators, keep grouping the whole number.
  if (/^\d{1,3}(\.\d{3})+\d+$/.test(s)) {
    return groupInt(s.replace(/\./g, ''));
  }

  if (s.includes(',')) {
    const i = s.lastIndexOf(',');
    intPart = s.slice(0, i).replace(/[.,]/g, '');
    decPart = s.slice(i + 1).replace(/[.,]/g, '').slice(0, 2);
  } else if (s.includes('.') && !THOUSANDS_RE.test(s)) {
    const i = s.lastIndexOf('.');
    const after = s.slice(i + 1);
    // A dot followed by exactly 3 digits at the end is a thousands
    // separator being typed (1.000); otherwise it is a decimal point.
    if (!(after.length === 3 && /^\d{1,3}$/.test(s.slice(0, i).replace(/\./g, '')) && s.indexOf('.') === i)) {
      intPart = s.slice(0, i).replace(/[.,]/g, '');
      decPart = after.replace(/[.,]/g, '').slice(0, 2);
    } else {
      intPart = s.replace(/\./g, '');
    }
  } else {
    intPart = s.replace(/\./g, '');
  }

  const grouped = groupInt(intPart || '0');
  return decPart === null ? grouped : `${grouped},${decPart}`;
}

/** Full monetary format: 100000 -> "100.000,00". */
export function formatMoney(n: number): string {
  return (Number(n) || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** Money with currency code: "100.000,00 PLN". */
export function formatMoneyWithCurrency(n: number, currency: string): string {
  return `${formatMoney(n)} ${currency}`.trim();
}

/** Grouped number with up to 2 decimals (percent / real value). */
export function formatNumber(n: number): string {
  return (Number(n) || 0).toLocaleString('pt-BR', {
    maximumFractionDigits: 2,
  });
}

/** Format a value for display inside an input when it loses focus. */
export function formatAmountForInput(n: number | null, money: boolean): string {
  if (n === null || !Number.isFinite(n)) return '';
  return money ? formatMoney(n) : formatNumber(n);
}
