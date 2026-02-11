export const US_STATE_CODES: readonly string[] = [
  "AL","AK","AZ","AR","CA","CO","CT","DE","FL","GA",
  "HI","ID","IL","IN","IA","KS","KY","LA","ME","MD",
  "MA","MI","MN","MS","MO","MT","NE","NV","NH","NJ",
  "NM","NY","NC","ND","OH","OK","OR","PA","RI","SC",
  "SD","TN","TX","UT","VT","VA","WA","WV","WI","WY",
];

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function emailTypoWarning(email: string): string | null {
  const lower = normalizeEmail(email);
  const commonTypos = [".con", ".cmo", ".cm", "@gmial.", "@gamil."];
  for (const t of commonTypos) {
    if (lower.includes(t)) return "Possible email typo detected. Please double-check your address.";
  }
  return null;
}

export function isValidUSState(state: string): boolean {
  const s = state.trim().toUpperCase();
  return US_STATE_CODES.includes(s);
}

export function validateDobISO(dateOfBirth: string, minAgeYears = 18): { ok: true } | { ok: false; message: string } {
  const dob = new Date(dateOfBirth);
  if (Number.isNaN(dob.getTime())) return { ok: false, message: "Invalid date of birth" };

  const now = new Date();
  if (dob.getTime() > now.getTime()) return { ok: false, message: "Date of birth cannot be in the future" };

  const age = getAgeYears(dob, now);
  if (age < minAgeYears) return { ok: false, message: `You must be at least ${minAgeYears} years old` };
  if (age > 120) return { ok: false, message: "Date of birth is not within a valid range" };

  return { ok: true };
}

function getAgeYears(dob: Date, now: Date): number {
  let age = now.getFullYear() - dob.getFullYear();
  const m = now.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < dob.getDate())) age--;
  return age;
}

export function normalizePhone(phone: string): string {
  const trimmed = phone.trim();
  const hasPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/[^\d]/g, "");
  return hasPlus ? `+${digits}` : digits;
}

export function isValidE164(phone: string): boolean {
  return /^\+[1-9]\d{9,14}$/.test(phone);
}

export function luhnCheck(value: string): boolean {
  const digits = value.replace(/\s|-/g, "");
  if (!/^\d{12,19}$/.test(digits)) return false;

  let sum = 0;
  let doubleIt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i]);
    if (doubleIt) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    doubleIt = !doubleIt;
  }
  return sum % 10 === 0;
}

export type CardType = "visa" | "mastercard" | "amex" | "discover" | "unknown";

export function detectCardType(cardNumber: string): CardType {
  const n = cardNumber.replace(/\s|-/g, "");
  if (!/^\d+$/.test(n)) return "unknown";

  if (n.startsWith("4")) return "visa";

  const first2 = Number(n.slice(0, 2));
  const first4 = Number(n.slice(0, 4));
  const first6 = Number(n.slice(0, 6));
  const first3 = Number(n.slice(0, 3));

  if ((first2 >= 51 && first2 <= 55) || (first4 >= 2221 && first4 <= 2720)) return "mastercard";
  if (n.startsWith("34") || n.startsWith("37")) return "amex";

  if (n.startsWith("6011") || n.startsWith("65")) return "discover";
  if (first3 >= 644 && first3 <= 649) return "discover";
  if (first6 >= 622126 && first6 <= 622925) return "discover";

  return "unknown";
}

export function routingNumberChecksumOK(routing: string): boolean {
  if (!/^\d{9}$/.test(routing)) return false;
  const d = routing.split("").map((c) => Number(c));
  const checksum = 3 * (d[0] + d[3] + d[6]) + 7 * (d[1] + d[4] + d[7]) + (d[2] + d[5] + d[8]);
  return checksum % 10 === 0;
}

export function parseUsdToCents(input: string | number): number | null {
  const s = typeof input === "number" ? input.toString() : input.trim();

  // Reject amounts with multiple leading zeros like 00012
  if (/^0{2,}\d/.test(s)) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;

  const [whole, frac = ""] = s.split(".");
  const cents = Number(whole) * 100 + Number((frac + "00").slice(0, 2));
  if (!Number.isFinite(cents)) return null;
  return cents;
}

export function centsToUsdNumber(cents: number): number {
  return Math.round(cents) / 100;
}
