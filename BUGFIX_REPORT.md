# SecureBank Bugfix Report

This document describes the root cause, fix, and prevention strategy for each reported customer issue in SecureBank.

---

## UI Issues

### UI-101: Dark Mode Text Visibility
**Root Cause**
Several pages used hardcoded light theme Tailwind classes such as `bg-white`, `bg-gray-50`, `text-gray-900`, etc. This forced the UI to remain light even when dark mode was enabled, causing inconsistent rendering (inputs appeared dark while the page remained white).

**Fix**
- Implemented theme token support using Tailwind-compatible CSS variables (`bg-background`, `bg-card`, `text-foreground`, `border-border`).
- Updated landing page, login, signup, and dashboard to use theme tokens instead of hardcoded light colors.

**Prevention**
- Avoid hardcoding `bg-white` / `text-gray-*` in app pages.
- Use centralized theme tokens and shared UI components for consistent styling.

---

## Validation Issues

### VAL-201: Email Validation Problems
**Root Cause**
Email input allowed mixed casing and did not provide warnings for common domain typos. Email normalization occurred silently.

**Fix**
- Emails are normalized (trimmed + lowercased) server-side.
- Added UI warning for users when email will be stored in lowercase.
- Added warning detection for common domain typos (e.g., `.con`).

**Prevention**
- Always normalize emails server-side.
- Keep warning logic separate from strict validation rules.

---

### VAL-202: Date of Birth Validation
**Root Cause**
DOB validation was missing, allowing future dates and underage users.

**Fix**
- Added strict DOB validation server-side:
  - Rejects future DOB values
  - Rejects users under 18
  - Rejects unrealistic ages

**Prevention**
- Centralize DOB validation logic and reuse in both client and server.

---

### VAL-203: State Code Validation
**Root Cause**
State field accepted any 2 uppercase letters (e.g., `XX`).

**Fix**
- Added validation against a real list of US state codes (server + client).

**Prevention**
- Use dropdown/select input for state where possible.

---

### VAL-204: Phone Number Format
**Root Cause**
Phone number accepted any numeric string.

**Fix**
- Enforced E.164 format validation.
- Server rejects invalid phone numbers.

**Prevention**
- Store phone numbers only in canonical E.164 format.

---

### VAL-205: Zero Amount Funding
**Root Cause**
Funding logic accepted `0` amount values.

**Fix**
- Server-side validation now rejects amounts <= 0.
- UI prevents submission for invalid values.

**Prevention**
- Treat server as the source of truth for validation.

---

### VAL-206: Card Number Validation
**Root Cause**
Card validation was incomplete and accepted invalid card numbers.

**Fix**
- Implemented Luhn checksum validation server-side.
- Rejects invalid PAN values.

**Prevention**
- Always validate card numbers using Luhn before processing.

---

### VAL-207: Routing Number Optional
**Root Cause**
Routing number was not required for bank transfers.

**Fix**
- Routing number is now required for ACH funding.
- Added routing number checksum validation.

**Prevention**
- Validate bank transfer fields with strict schemas.

---

### VAL-208: Weak Password Requirements
**Root Cause**
Password validation only checked length.

**Fix**
- Enforced strong password rules:
  - Minimum 12 characters
  - Must contain uppercase, lowercase, number, and symbol
  - Rejects common passwords

**Prevention**
- Centralize password policy validation and reuse in client + server.

---

### VAL-209: Amount Input Issues
**Root Cause**
Amounts like `000001.00` were accepted and stored, causing confusing transaction records.

**Fix**
- Added strict amount parsing rules that reject multiple leading zeros.
- Normalizes amount to cents integer storage.

**Prevention**
- Store money as integer cents and validate input formatting.

---

### VAL-210: Card Type Detection
**Root Cause**
Card type detection was incomplete and rejected many valid Mastercards.

**Fix**
- Added updated card type detection rules including modern Mastercard range (2221–2720).

**Prevention**
- Use updated BIN range rules and avoid overly strict client-side rejection.

---

## Security Issues

### SEC-301: SSN Storage
**Root Cause**
SSNs were stored as plaintext in SQLite.

**Fix**
- Implemented AES-256-GCM encryption at rest for SSN values.
- Prevented SSN values from being returned in API responses.

**Prevention**
- Never store sensitive identifiers unencrypted.
- Prefer storing last4 or verification token instead of full SSN where possible.

---

### SEC-302: Insecure Random Numbers
**Root Cause**
Account numbers were generated using `Math.random()`.

**Fix**
- Replaced account number generation with crypto-secure randomness (`crypto.randomInt`).

**Prevention**
- Do not use `Math.random()` for security-sensitive values.

---

### SEC-303: XSS Vulnerability
**Root Cause**
Transaction descriptions were rendered with `dangerouslySetInnerHTML`.

**Fix**
- Removed unsafe HTML rendering.
- Transaction descriptions now render as plain text.

**Prevention**
- Never render user-provided data using raw HTML unless sanitized with a strict allowlist.

---

### SEC-304: Session Management
**Root Cause**
Multiple valid sessions were allowed for the same user and were not invalidated on login. Additionally, JWT tokens could be identical if login/signup occurred within the same second because the payload only contained `userId`. To ensure every session is uniquely identifiable, a `jti` (UUID) was added to the JWT payload so each login generates a new unique token.

**Fix**
- Enforced single-session policy:
  - Login/signup invalidates existing sessions before creating a new one.

**Prevention**
- Always define and enforce session policy (single vs multiple sessions).
- Always include a unique session identifier (`jti`) in JWTs to prevent token collisions and allow reliable session invalidation.

---

## Logic and Performance Issues

### PERF-401: Account Creation Error
**Root Cause**
When DB operations failed, a fake account object was returned with a default `$100` balance.

**Fix**
- Removed fallback object creation.
- DB failures now throw errors properly.

**Prevention**
- Never fabricate financial objects as fallback behavior.

---

### PERF-402: Logout Issues
**Root Cause**
Logout always returned success even if no session existed.

**Fix**
- Logout now checks DB delete result and returns `success: false` if nothing was removed.

**Prevention**
- Always base responses on DB operation results.

---

### PERF-403: Session Expiry
**Root Cause**
Sessions remained valid until the exact expiry boundary, increasing risk near expiration.

**Fix**
- Implemented a safety buffer so sessions expiring soon are treated as invalid.

**Prevention**
- Centralize session expiry checks and include clock-skew buffers.

---

### PERF-404: Transaction Sorting
**Root Cause**
Transaction queries lacked deterministic ordering.

**Fix**
- Added stable ordering: `ORDER BY createdAt DESC, id DESC`.

**Prevention**
- Always enforce deterministic ordering for transaction history.

---

### PERF-405: Missing Transactions
**Root Cause**
Funding mutation inserted transactions but fetched incorrect records and UI cache was not consistently refreshed.

**Fix**
- Fixed insert-return logic using `.returning().get()`.
- Added query invalidation to refresh transaction history after funding.

**Prevention**
- Use correct insert-return patterns and enforce cache invalidation rules.

---

### PERF-406: Balance Calculation
**Root Cause**
Balances were stored as floating point and updated incorrectly, causing drift after many transactions.

**Fix**
- Converted all money fields to integer cents.
- Balance updates occur atomically inside a DB transaction.

**Prevention**
- Never store money as float. Use integer cents.

---

### PERF-407: Performance Degradation
**Root Cause**
Repeated recalculations and lack of indexing slowed down transaction processing.

**Fix**
- Reduced unnecessary recalculation.
- Improved DB logic by using integer cents and atomic updates.

**Prevention**
- Use indexes and avoid recalculating totals from full history repeatedly.

---

### PERF-408: Resource Leak
**Root Cause**
Database initialization could create multiple connections (especially during dev reload).

**Fix**
- Implemented a singleton DB instance pattern.
- Prevented repeated DB initialization.

**Prevention**
- Always create DB clients as singletons in Next.js App Router.

---

# Test Coverage

Automated tests were added under `tests/` and can be executed with:

```bash
npm test
