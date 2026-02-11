import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { protectedProcedure, router } from "../trpc";
import { db } from "@/lib/db";
import { accounts, transactions } from "@/lib/db/schema";
import { eq, and, sql, desc } from "drizzle-orm";
import crypto from "crypto";
import { luhnCheck, detectCardType, routingNumberChecksumOK, centsToUsdNumber } from "@/lib/validation";

function generateAccountNumber(): string {
  // SEC-302: use cryptographically strong random
  const n = crypto.randomInt(0, 10_000_000_000); // 0..9999999999
  return n.toString().padStart(10, "0");
}

const fundingSourceSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("card"),
    cardNumber: z
      .string()
      .transform((v) => v.replace(/[\s-]/g, ""))
      .refine((v) => /^\d{12,19}$/.test(v), "Card number must be 12-19 digits")
      .refine((v) => luhnCheck(v), "Invalid card number")
      .refine((v) => detectCardType(v) !== "unknown", "Unsupported card type"),
  }),
  z.object({
    type: z.literal("bank"),
    bankAccountNumber: z
      .string()
      .transform((v) => v.trim())
      .refine((v) => /^\d{4,17}$/.test(v), "Bank account number must be 4-17 digits"),
    routingNumber: z
      .string()
      .transform((v) => v.trim())
      .refine((v) => /^\d{9}$/.test(v), "Routing number must be 9 digits")
      .refine((v) => routingNumberChecksumOK(v), "Invalid routing number"),
  }),
]);

export const accountRouter = router({
  createAccount: protectedProcedure
    .input(z.object({ accountType: z.enum(["checking", "savings"]) }))
    .mutation(async ({ input, ctx }) => {
      const existingAccount = await db
        .select()
        .from(accounts)
        .where(and(eq(accounts.userId, ctx.user.id), eq(accounts.accountType, input.accountType)))
        .get();

      if (existingAccount) {
        throw new TRPCError({ code: "CONFLICT", message: `You already have a ${input.accountType} account` });
      }

      let accountNumber = "";
      for (let i = 0; i < 20; i++) {
        accountNumber = generateAccountNumber();
        const existing = await db.select().from(accounts).where(eq(accounts.accountNumber, accountNumber)).get();
        if (!existing) break;
        if (i === 19) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Failed to generate account number" });
      }

      const inserted = await db
        .insert(accounts)
        .values({
          userId: ctx.user.id,
          accountNumber,
          accountType: input.accountType,
          balance: 0,
          status: "active",
        })
        .returning()
        .get();

      if (!inserted) {
        // PERF-401: don't fabricate balances on failure
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Failed to create account" });
      }

      return inserted;
    }),

  getAccounts: protectedProcedure.query(async ({ ctx }) => {
    return db.select().from(accounts).where(eq(accounts.userId, ctx.user.id));
  }),

  fundAccount: protectedProcedure
    .input(
      z.object({
        accountId: z.number(),
        // Accept dollars as number from the UI, but store cents in DB
        amount: z.number().finite().refine((v) => v >= 0.01, "Amount must be at least $0.01"),
        fundingSource: fundingSourceSchema,
      })
    )
    .mutation(async ({ input, ctx }) => {
      const cents = Math.round(input.amount * 100);
      if (cents <= 0) {
        // VAL-205
        throw new TRPCError({ code: "BAD_REQUEST", message: "Amount must be at least $0.01" });
      }

      const account = await db
        .select()
        .from(accounts)
        .where(and(eq(accounts.id, input.accountId), eq(accounts.userId, ctx.user.id)))
        .get();

      if (!account) throw new TRPCError({ code: "NOT_FOUND", message: "Account not found" });
      if (account.status !== "active") throw new TRPCError({ code: "BAD_REQUEST", message: "Account is not active" });

      const description =
        input.fundingSource.type === "card" ? `Funding from card (${detectCardType(input.fundingSource.cardNumber)})` : "Funding from bank transfer";

      // PERF-406 + PERF-405: use integer cents and perform insert+balance update atomically
      let insertedTx: any = null;
      let newBalanceCents = 0;

      db.transaction((tx) => {
        insertedTx = tx
          .insert(transactions)
          .values({
            accountId: input.accountId,
            type: "deposit",
            amount: cents,
            description,
            status: "completed",
            processedAt: new Date().toISOString(),
          })
          .returning()
          .get();

        tx.update(accounts)
          .set({ balance: sql`${accounts.balance} + ${cents}` })
          .where(eq(accounts.id, input.accountId))
          .run();

        const updated = tx.select().from(accounts).where(eq(accounts.id, input.accountId)).get();
        newBalanceCents = updated?.balance ?? 0;
      });

      return {
        transaction: insertedTx,
        newBalance: centsToUsdNumber(newBalanceCents),
      };
    }),

  getTransactions: protectedProcedure
    .input(z.object({ accountId: z.number() }))
    .query(async ({ input, ctx }) => {
      const account = await db
        .select()
        .from(accounts)
        .where(and(eq(accounts.id, input.accountId), eq(accounts.userId, ctx.user.id)))
        .get();

      if (!account) throw new TRPCError({ code: "NOT_FOUND", message: "Account not found" });

      // PERF-404: stable deterministic sorting
      const accountTransactions = await db
        .select()
        .from(transactions)
        .where(eq(transactions.accountId, input.accountId))
        .orderBy(desc(transactions.createdAt), desc(transactions.id));

      // PERF-407: avoid N+1 query (accountType is same for all)
      return accountTransactions.map((t) => ({ ...t, accountType: account.accountType }));
    }),
});
