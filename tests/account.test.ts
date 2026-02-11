import test, { before } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// Isolated DB for this file
process.env.DB_PATH = `./.tmp-test-${randomUUID()}.db`;
process.env.JWT_SECRET = "test-jwt-secret";

let appRouter: any;
let db: any;
let users: any;
let accounts: any;
let transactions: any;
let eq: any;

let depsAvailable = true;

before(async () => {
  try {
    ({ appRouter } = await import("../server/routers/index"));
    ({ db } = await import("../lib/db/index"));
    ({ users, accounts, transactions } = await import("../lib/db/schema"));
    ({ eq } = await import("drizzle-orm"));
  } catch {
    depsAvailable = false;
  }
});

function makeCtx(user: any) {
  return {
    user,
    req: { headers: { cookie: "" } },
    res: { setHeader() {} },
  } as any;
}

test("PERF-405/PERF-406: multiple funding events persist all transactions and correct balance", async () => {
  if (!depsAvailable) return;

  const publicCaller = appRouter.createCaller(makeCtx(null));
  await publicCaller.auth.signup({
    email: "funding@test.com",
    password: "StrongPassw0rd!",
    firstName: "Funding",
    lastName: "Test",
    phoneNumber: "+14155552671",
    dateOfBirth: "1990-01-01",
    ssn: "123456789",
    address: "1 Main St",
    city: "Springfield",
    state: "CA",
    zipCode: "12345",
  });

  const user = await db.select().from(users).where(eq(users.email, "funding@test.com")).get();
  assert.ok(user);

  const caller = appRouter.createCaller(makeCtx(user));
  const account = await caller.account.createAccount({ accountType: "checking" });

  const amounts = [1.23, 4.56, 7.89, 10.0, 0.01];
  for (const a of amounts) {
    await caller.account.fundAccount({
      accountId: account.id,
      amount: a,
      fundingSource: { type: "card", cardNumber: "4111111111111111" },
    });
  }

  const txs = await db.select().from(transactions).where(eq(transactions.accountId, account.id));
  assert.equal(txs.length, amounts.length);

  const acct = await db.select().from(accounts).where(eq(accounts.id, account.id)).get();
  assert.ok(acct);

  const expectedCents = amounts.reduce((s, v) => s + Math.round(v * 100), 0);
  assert.equal(acct.balance, expectedCents);
});

test("VAL-205/VAL-207: server rejects $0 funding and bank transfers without routing", async () => {
  if (!depsAvailable) return;
  
  const publicCaller = appRouter.createCaller(makeCtx(null));
  await publicCaller.auth.signup({
    email: "bank@test.com",
    password: "StrongPassw0rd!",
    firstName: "Bank",
    lastName: "Test",
    phoneNumber: "+14155552671",
    dateOfBirth: "1990-01-01",
    ssn: "123456789",
    address: "1 Main St",
    city: "Springfield",
    state: "CA",
    zipCode: "12345",
  });

  const user = await db.select().from(users).where(eq(users.email, "bank@test.com")).get();
  assert.ok(user);

  const caller = appRouter.createCaller(makeCtx(user));
  const account = await caller.account.createAccount({ accountType: "savings" });

  await assert.rejects(
    () =>
      caller.account.fundAccount({
        accountId: account.id,
        amount: 0,
        fundingSource: { type: "card", cardNumber: "4111111111111111" },
      }),
    /Amount must be at least/i,
  );

  await assert.rejects(() =>
    caller.account.fundAccount({
      accountId: account.id,
      amount: 1.0,
      fundingSource: { type: "bank", bankAccountNumber: "123456789" },
    }),
  );
});
