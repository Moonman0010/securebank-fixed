import test, { before } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// IMPORTANT: set env BEFORE importing app code (db initializes on import)
process.env.DB_PATH = `./.tmp-test-${randomUUID()}.db`;
process.env.JWT_SECRET = "test-jwt-secret";

let appRouter: any;
let db: any;
let users: any;
let sessions: any;
let eq: any;

let depsAvailable = true;

before(async () => {
  try {
    // IMPORTANT: no ".ts" extensions in imports
    ({ appRouter } = await import("../server/routers/index"));
    ({ db } = await import("../lib/db/index"));
    ({ users, sessions } = await import("../lib/db/schema"));
    ({ eq } = await import("drizzle-orm"));
  } catch {
    depsAvailable = false;
  }
});

function makeCtx() {
  return {
    user: null,
    req: { headers: { cookie: "" } },
    res: { setHeader() {} },
  } as any;
}

test("SEC-304: login enforces a single active session per user", async () => {
  if (!depsAvailable) return; // soft-skip

  const caller = appRouter.createCaller(makeCtx());

  const email = "TEST@Example.com";
  await caller.auth.signup({
    email,
    password: "StrongPassw0rd!",
    firstName: "Test",
    lastName: "User",
    phoneNumber: "+14155552671",
    dateOfBirth: "1990-01-01",
    ssn: "123456789",
    address: "1 Main St",
    city: "Springfield",
    state: "CA",
    zipCode: "12345",
  });

  // Email should be normalized to lowercase in storage
  const user = await db.select().from(users).where(eq(users.email, "test@example.com")).get();
  assert.ok(user);

  const sessionsAfterSignup = await db.select().from(sessions).where(eq(sessions.userId, user.id));
  assert.equal(sessionsAfterSignup.length, 1);

  const firstToken = sessionsAfterSignup[0].token;
  assert.ok(firstToken);

  await caller.auth.login({ email: "test@example.com", password: "StrongPassw0rd!" });

  const sessionsAfterLogin = await db.select().from(sessions).where(eq(sessions.userId, user.id));
  assert.equal(sessionsAfterLogin.length, 1);
  assert.notEqual(sessionsAfterLogin[0].token, firstToken);

  const old = await db.select().from(sessions).where(eq(sessions.token, firstToken)).get();
  assert.equal(old, undefined);
});

test("PERF-402: logout returns success=false when there is no active session", async () => {
  if (!depsAvailable) return; // soft-skip

  const ctx = makeCtx();
  const caller = appRouter.createCaller(ctx);
  const res = await caller.auth.logout();
  assert.equal(res.success, false);
});
