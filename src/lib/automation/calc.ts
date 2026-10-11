// "Calculate a value" (Task 76, GoHighLevel's math step): one operation on a number, money or date custom field. Pure, no server imports:
// the executor, the test run and the builder read it.
//   * Numbers and money are worked out as exact decimals (each number read as the decimal it prints as, so 0.1 is one tenth, never the
//     float's binary value), then rounded once: money to whole cents, half away from zero; a number to 10 decimal places. No NaN or
//     Infinity is ever an answer.
//   * Dates are calendar days (a date field holds YYYY-MM-DD, no time and so no time zone). A month or a year added to the 29th-31st
//     lands on the month's last day when that day does not exist (Jan 31 + 1 month is Feb 28, or 29 in a leap year).
import { dollars } from "./conditions";

export const CALC_OPS = ["add", "subtract", "multiply", "divide", "add_days", "add_months", "add_years", "subtract_days", "subtract_months", "subtract_years"] as const;
export type CalcOp = (typeof CALC_OPS)[number];
export type CalcType = "number" | "money" | "date";
export const CALC_TYPES: readonly CalcType[] = ["number", "money", "date"];

const isDateOp = (op: CalcOp) => op.includes("_");
export const isCalcType = (type: string | undefined): type is CalcType => (CALC_TYPES as readonly string[]).includes(type ?? "");
/** The operations that fit a field's type: date steps for a date, arithmetic for a number or money; every one when no field is chosen. */
export const opsFor = (type: CalcType | undefined): CalcOp[] => CALC_OPS.filter((op) => type === undefined || isDateOp(op) === (type === "date"));
/** The type a field must have to give the amount: money added to or taken from money (both in cents), else a number (a count of days,
 *  months or years for a date, a plain number otherwise). A money field read as a count or a factor would be read in cents. */
export const amountFieldType = (target: CalcType, op: CalcOp): "money" | "number" => (target === "money" && (op === "add" || op === "subtract") ? "money" : "number");

type Result = { ok: true; value: number | string } | { ok: false; code: "MISSING_VALUE" | "CALC_DIVIDE_BY_ZERO" | "CALC_TYPE" };
const TYPE: Result = { ok: false, code: "CALC_TYPE" };

// BigInt() calls, not literals: the build targets ES2017
const ZERO = BigInt(0);
const ONE = BigInt(1);
const TWO = BigInt(2);
const TEN = BigInt(10);

// A finite number as the exact decimal it prints as: [numerator, denominator], the denominator a power of ten.
function decimal(n: number): [bigint, bigint] {
  const [mantissa = "0", exponent = "0"] = String(n).split("e");
  const [whole = "0", fraction = ""] = mantissa.split(".");
  const scale = fraction.length - Number(exponent);
  const digits = BigInt(whole + fraction); // "-1" + "5" is -15; "-0" + "5" is -5
  return scale >= 0 ? [digits, TEN ** BigInt(scale)] : [digits * TEN ** BigInt(-scale), ONE];
}

// num / den (den > 0) rounded to a whole number, half away from zero.
function round(num: bigint, den: bigint): bigint {
  const quotient = num / den; // truncates toward zero
  const rest = num % den;
  const twice = (rest < ZERO ? -rest : rest) * TWO;
  return twice >= den ? quotient + (num < ZERO ? -ONE : ONE) : quotient;
}

function arithmetic(type: "number" | "money", value: number, op: CalcOp, amount: number): Result {
  const [a, b] = decimal(value);
  const [c, d] = decimal(amount);
  let num: bigint;
  let den: bigint;
  if (op === "add") [num, den] = [a * d + c * b, b * d];
  else if (op === "subtract") [num, den] = [a * d - c * b, b * d];
  else if (op === "multiply") [num, den] = [a * c, b * d];
  else [num, den] = c < ZERO ? [-a * d, -b * c] : [a * d, b * c]; // divide (c is not 0)
  if (type === "money") {
    const cents = Number(round(num, den));
    return Number.isSafeInteger(cents) ? { ok: true, value: cents } : TYPE;
  }
  // a number: 10 decimal places, read back through its text so the result is the double nearest that decimal
  const scaled = round(num * TEN ** BigInt(10), den);
  const digits = (scaled < ZERO ? -scaled : scaled).toString().padStart(11, "0");
  const result = Number(`${scaled < ZERO ? "-" : ""}${digits.slice(0, -10)}.${digits.slice(-10)}`);
  return Number.isFinite(result) ? { ok: true, value: result } : TYPE;
}

const DAY_MS = 86_400_000;
const ymd = (at: Date) => at.toISOString().slice(0, 10);

function shiftDate(value: string, op: CalcOp, amount: number): Result {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match || !Number.isInteger(amount)) return TYPE;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const start = new Date(Date.UTC(year, month - 1, day));
  if (year < 1000 || ymd(start) !== value) return TYPE; // not a calendar day (2026-02-30), or a year Date.UTC reads as 19xx
  const n = op.startsWith("subtract") ? -amount : amount;
  let at: Date;
  if (op.endsWith("_days")) at = new Date(start.getTime() + n * DAY_MS);
  else {
    const months = year * 12 + (month - 1) + (op.endsWith("_years") ? n * 12 : n);
    const [y, m] = [Math.floor(months / 12), ((months % 12) + 12) % 12];
    if (y < 1000 || y > 9999) return TYPE; // before Date.UTC, which reads a year below 100 as 19xx
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); // day 0 of the next month is this month's last day
    at = new Date(Date.UTC(y, m, Math.min(day, last)));
  }
  const y = at.getUTCFullYear();
  return Number.isNaN(at.getTime()) || y < 1000 || y > 9999 ? TYPE : { ok: true, value: ymd(at) };
}

/** One operation on a field's stored value: money in whole cents, a date as YYYY-MM-DD. A date operation on a number or money field, or
 *  the reverse, or a value that is not what the field's type holds, is CALC_TYPE. */
export function calculate(input: { type: CalcType; value: number | string | null; op: CalcOp; amount: number }): Result {
  const { type, value, op, amount } = input;
  if (isDateOp(op) !== (type === "date") || !Number.isFinite(amount)) return TYPE;
  if (value === null || value === "") return { ok: false, code: "MISSING_VALUE" };
  if (type === "date") return typeof value === "string" ? shiftDate(value, op, amount) : TYPE;
  if (typeof value !== "number" || !Number.isFinite(value)) return TYPE;
  if (op === "divide" && amount === 0) return { ok: false, code: "CALC_DIVIDE_BY_ZERO" };
  return arithmetic(type, value, op, amount);
}

/** The step's sentence: "Add 6 months to Next service date", "Add $50.00 to Balance", "Divide Visits by 3". `amount` is a number, or the
 *  field it is read from; money added or taken away is in cents. */
export function calcSentence(op: CalcOp, amount: number | { label: string }, field: { label: string; type?: string }): string {
  const target = field.label;
  if (isDateOp(op)) {
    const [verb, unit = "days"] = op.split("_");
    const count = typeof amount === "number" ? `${amount} ${amount === 1 ? unit.slice(0, -1) : unit}` : `as many ${unit} as ${amount.label}`;
    return verb === "add" ? `Add ${count} to ${target}` : `Subtract ${count} from ${target}`;
  }
  const by = typeof amount !== "number" ? `the value of ${amount.label}` : field.type === "money" && (op === "add" || op === "subtract") ? dollars(amount) : String(amount);
  if (op === "add") return `Add ${by} to ${target}`;
  if (op === "subtract") return `Subtract ${by} from ${target}`;
  return `${op === "multiply" ? "Multiply" : "Divide"} ${target} by ${by}`;
}
