// Bill numbers: how they look, where they start, and giving out the next one.
import { type AppEnv, type Ctx, HttpError, int, one, oneOf, save, settings, stmt, str, today } from './lib';
import { DATES_FOR, type Numbers, billNumber, billStem, countKey } from '../shared/calc';
import type { Settings } from '../shared/settings';

export function numbersFrom(p: unknown, v: any): { prefix: string; numbers: Numbers } {
  const prefix = str(p, 'Bill letters', 10).toUpperCase();
  if (!/^([A-Z0-9]([A-Z0-9/-]*[A-Z0-9])?)?$/.test(prefix)) throw new HttpError(400, 'The letters can only be A to Z, numbers, and - or / between them');
  const numbers: Numbers = { restart: oneOf(v?.restart, ['day', 'month', 'year', 'never'] as const, 'Start again'), date: oneOf(v.date, ['day', 'month', 'year', 'none'] as const, 'Date in the number'), sep: oneOf(v.sep, ['-', '/', ''] as const, 'Sign between the parts'), digits: int(v.digits, 'Digits', 1, 6), first: int(v.first, 'First number', 1, 999_999) };
  if (!DATES_FOR[numbers.restart].includes(numbers.date)) throw new HttpError(400, 'Put the date in the bill number, or two bills would get the same number');
  return { prefix, numbers };
}

/** The highest number used so far with these letters and this date. */
async function highest(env: AppEnv, stem: string): Promise<number> {
  const rest = 'substr(number, ?2)', r = await one<{ n: number | null }>(env, `SELECT max(CAST(${rest} AS INTEGER)) n FROM orders WHERE substr(number, 1, ?2 - 1) = ?1 AND length(${rest}) BETWEEN 1 AND 7 AND ${rest} NOT GLOB '*[^0-9]*'`, stem, stem.length + 1);
  return r?.n ?? 0;
}
/** The number the next bill gets. */
async function peek(env: AppEnv, prefix: string, n: Numbers, day: string): Promise<number> {
  const last = await one<{ last: number }>(env, 'SELECT last FROM day_numbers WHERE day = ?', countKey(n, day)), next = last ? last.last + 1 : n.first;
  return (await one(env, 'SELECT 1 FROM orders WHERE number = ?', billNumber(prefix, n, day, next))) ? (await highest(env, billStem(prefix, n, day))) + 1 : next;
}
const count = (env: AppEnv, key: string, last: number, how = 'excluded.last') => stmt(env, `INSERT INTO day_numbers (day, last) VALUES (?,?) ON CONFLICT (day) DO UPDATE SET last = ${how}`, key, last);

/** Shows what a choice in Settings would give, before it is saved. */
export async function nextNumber(c: Ctx) {
  const { prefix, numbers } = numbersFrom(c.body.prefix, c.body.numbers), day = today(await settings(c.env)), next = await peek(c.env, prefix, numbers, day);
  return { next, stem: billStem(prefix, numbers, day) };
}
/** Lets the owner say which number comes next. A number that is already on a bill cannot come again. */
export async function startAt(env: AppEnv, s: Settings, next: number): Promise<D1PreparedStatement> {
  const { prefix, numbers } = s.sales, day = today(s), used = await highest(env, billStem(prefix, numbers, day));
  if (next <= used) throw new HttpError(400, `${billNumber(prefix, numbers, day, used)} is already used, so the next bill can be ${used + 1} or higher. To start lower, change the letters.`);
  return count(env, countKey(numbers, day), next - 1);
}

/** Saves a new order under the next number. `build` gets the SQL and the values for its two number columns. */
export async function saveNumbered(env: AppEnv, s: Settings, day: string, build: (n: { columns: string; values: unknown[]; from: string; key: string }) => D1PreparedStatement[]) {
  const { prefix, numbers } = s.sales, key = countKey(numbers, day), stem = billStem(prefix, numbers, day);
  const list = [count(env, key, numbers.first, 'last + 1'), ...build({ columns: `last, ? || printf(?, last)`, values: [stem, `%0${numbers.digits}d`], from: 'FROM day_numbers WHERE day = ?', key })];
  try { return await save(env, list); } catch (e) {
    if (!(e instanceof HttpError && e.code === 'number')) throw e;
    // The owner went back to an earlier pattern. Go on after the last bill that has it.
    await count(env, key, await highest(env, stem), 'max(last, excluded.last)').run();
    return save(env, list);
  }
}
