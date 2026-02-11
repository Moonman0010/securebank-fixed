import { drizzle } from "drizzle-orm/better-sqlite3";
import Database from "better-sqlite3";
import * as schema from "./schema";

// Allow tests to use an isolated database file.
const dbPath = process.env.DB_PATH || "bank.db";

// In Next.js dev (HMR), modules can be re-evaluated.
// Keep a single SQLite connection per process to avoid connection leaks.
const globalForDb = globalThis as unknown as {
  __securebank_sqlite?: Database.Database;
};

const sqlite = globalForDb.__securebank_sqlite ?? new Database(dbPath);
if (process.env.NODE_ENV !== "production") {
  globalForDb.__securebank_sqlite = sqlite;
}

export const db = drizzle(sqlite, { schema });

function getColumnType(table: string, column: string): string | null {
  try {
    const rows = sqlite
      .prepare(`PRAGMA table_info(${table});`)
      .all() as Array<{ name: string; type: string }>;
    const found = rows.find((r) => r.name === column);
    return found?.type ?? null;
  } catch {
    return null;
  }
}

function migrateMoneyColumnsToCents() {
  const balanceType = getColumnType("accounts", "balance");
  const amountType = getColumnType("transactions", "amount");
  const needsAccountsMigration = balanceType?.toUpperCase() === "REAL";
  const needsTxMigration = amountType?.toUpperCase() === "REAL";

  if (!needsAccountsMigration && !needsTxMigration) return;

  // SQLite can't ALTER COLUMN TYPE. We'll create new tables, copy, and swap.
  sqlite.exec("BEGIN;");
  try {
    if (needsAccountsMigration) {
      sqlite.exec(`
        ALTER TABLE accounts RENAME TO accounts_old;
        CREATE TABLE accounts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id),
          account_number TEXT UNIQUE NOT NULL,
          account_type TEXT NOT NULL,
          balance INTEGER DEFAULT 0 NOT NULL,
          status TEXT DEFAULT 'pending',
          created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );
        INSERT INTO accounts (id, user_id, account_number, account_type, balance, status, created_at)
        SELECT id, user_id, account_number, account_type,
               CAST(ROUND(balance * 100.0, 0) AS INTEGER),
               status, created_at
        FROM accounts_old;
        DROP TABLE accounts_old;
      `);
    }

    if (needsTxMigration) {
      sqlite.exec(`
        ALTER TABLE transactions RENAME TO transactions_old;
        CREATE TABLE transactions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          account_id INTEGER NOT NULL REFERENCES accounts(id),
          type TEXT NOT NULL,
          amount INTEGER NOT NULL,
          description TEXT,
          status TEXT DEFAULT 'pending' NOT NULL,
          created_at TEXT DEFAULT CURRENT_TIMESTAMP,
          processed_at TEXT
        );
        INSERT INTO transactions (id, account_id, type, amount, description, status, created_at, processed_at)
        SELECT id, account_id, type,
               CAST(ROUND(amount * 100.0, 0) AS INTEGER),
               description, status, created_at, processed_at
        FROM transactions_old;
        DROP TABLE transactions_old;
      `);
    }

    sqlite.exec("COMMIT;");
  } catch (e) {
    sqlite.exec("ROLLBACK;");
    // If migration fails, leave existing schema. Better to run than crash.
    // eslint-disable-next-line no-console
    console.warn("Money column migration failed:", e);
  }
}

export function initDb() {
  // Create tables if they don't exist.
  // Note: money is stored as INTEGER cents to avoid floating point drift.
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      first_name TEXT NOT NULL,
      last_name TEXT NOT NULL,
      phone_number TEXT NOT NULL,
      date_of_birth TEXT NOT NULL,
      ssn TEXT NOT NULL,
      address TEXT NOT NULL,
      city TEXT NOT NULL,
      state TEXT NOT NULL,
      zip_code TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      account_number TEXT UNIQUE NOT NULL,
      account_type TEXT NOT NULL,
      balance INTEGER DEFAULT 0 NOT NULL,
      status TEXT DEFAULT 'pending',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id INTEGER NOT NULL REFERENCES accounts(id),
      type TEXT NOT NULL,
      amount INTEGER NOT NULL,
      description TEXT,
      status TEXT DEFAULT 'pending' NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      processed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      token TEXT UNIQUE NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_transactions_account_created ON transactions(account_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
  `);

  migrateMoneyColumnsToCents();
}

// Initialize database on import
initDb();
