import test from "node:test";
import assert from "node:assert/strict";

import {
  luhnCheck,
  detectCardType,
  routingNumberChecksumOK,
  parseUsdToCents,
  validateDobISO,
  isValidE164,
  isValidUSState,
} from "../lib/validation.ts";


test("VAL-206: Luhn rejects invalid card numbers and accepts valid", () => {
  // Visa test number
  assert.equal(luhnCheck("4111111111111111"), true);
  assert.equal(luhnCheck("4111111111111112"), false);
});

test("VAL-210: Card type detection handles modern Mastercard ranges", () => {
  // 2221... is Mastercard range
  assert.equal(detectCardType("2221000000000009"), "mastercard");
  assert.equal(detectCardType("5555555555554444"), "mastercard");
  assert.equal(detectCardType("4111111111111111"), "visa");
});

test("VAL-207: Routing number checksum validation", () => {
  // Common example routing number (Bank of America)
  assert.equal(routingNumberChecksumOK("021000322"), true);
  assert.equal(routingNumberChecksumOK("021000323"), false);
});

test("VAL-209: Amount parser rejects multiple leading zeros", () => {
  assert.equal(parseUsdToCents("00012"), null);
  assert.equal(parseUsdToCents("012"), 1200);
  assert.equal(parseUsdToCents("12.34"), 1234);
});

test("VAL-202: DOB validation rejects future dates and minors", () => {
  const future = new Date();
  future.setFullYear(future.getFullYear() + 1);
  const yyyy = future.getFullYear();
  const mm = String(future.getMonth() + 1).padStart(2, "0");
  const dd = String(future.getDate()).padStart(2, "0");
  assert.equal(validateDobISO(`${yyyy}-${mm}-${dd}`).ok, false);

  const minor = new Date();
  minor.setFullYear(minor.getFullYear() - 10);
  const yyyy2 = minor.getFullYear();
  const mm2 = String(minor.getMonth() + 1).padStart(2, "0");
  const dd2 = String(minor.getDate()).padStart(2, "0");
  assert.equal(validateDobISO(`${yyyy2}-${mm2}-${dd2}`).ok, false);
});

test("VAL-204 / VAL-203: phone and state validation basics", () => {
  assert.equal(isValidE164("+14155552671"), true);
  assert.equal(isValidE164("4155552671"), false);
  assert.equal(isValidUSState("CA"), true);
  assert.equal(isValidUSState("XX"), false);
});
