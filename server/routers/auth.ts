import { z } from "zod";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { TRPCError } from "@trpc/server";
import { publicProcedure, router } from "../trpc";
import { db } from "@/lib/db";
import { users, sessions } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import {
  normalizeEmail,
  normalizePhone,
  isValidE164,
  validateDobISO,
  isValidUSState,
} from "@/lib/validation";
import { encryptSSN } from "../utils/ssn";
import { randomUUID } from "node:crypto";

function cookieForSession(token: string, maxAgeSeconds: number) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}${secure}`;
}

const passwordSchema = z
  .string()
  .min(12, "Password must be at least 12 characters")
  .refine((v) => /[a-z]/.test(v), "Password must contain a lowercase letter")
  .refine((v) => /[A-Z]/.test(v), "Password must contain an uppercase letter")
  .refine((v) => /\d/.test(v), "Password must contain a number")
  .refine((v) => /[^A-Za-z0-9]/.test(v), "Password must contain a symbol");

export const authRouter = router({
  signup: publicProcedure
    .input(
      z.object({
        email: z
          .string()
          .email()
          .transform((v) => normalizeEmail(v)),
        password: passwordSchema,
        firstName: z.string().min(1),
        lastName: z.string().min(1),
        phoneNumber: z
          .string()
          .transform((v) => normalizePhone(v))
          .refine((v) => isValidE164(v.startsWith("+") ? v : `+${v}`), "Phone must be a valid international number"),
        dateOfBirth: z.string().refine((v) => validateDobISO(v).ok, "Invalid date of birth"),
        ssn: z.string().regex(/^\d{9}$/, "SSN must be 9 digits"),
        address: z.string().min(1),
        city: z.string().min(1),
        state: z
          .string()
          .transform((v) => v.trim().toUpperCase())
          .refine((v) => isValidUSState(v), "Invalid US state code"),
        zipCode: z.string().regex(/^\d{5}$/, "ZIP code must be 5 digits"),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const existingUser = await db.select().from(users).where(eq(users.email, input.email)).get();

      if (existingUser) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "User already exists",
        });
      }

      const dobCheck = validateDobISO(input.dateOfBirth);
      if (!dobCheck.ok) {
        throw new TRPCError({ code: "BAD_REQUEST", message: dobCheck.message });
      }

      const hashedPassword = await bcrypt.hash(input.password, 12);

      await db.insert(users).values({
        email: input.email,
        password: hashedPassword,
        firstName: input.firstName,
        lastName: input.lastName,
        phoneNumber: normalizePhone(input.phoneNumber).startsWith("+")
          ? normalizePhone(input.phoneNumber)
          : `+${normalizePhone(input.phoneNumber)}`,
        dateOfBirth: input.dateOfBirth,
        ssn: encryptSSN(input.ssn),
        address: input.address,
        city: input.city,
        state: input.state,
        zipCode: input.zipCode,
      });

      const user = await db.select().from(users).where(eq(users.email, input.email)).get();
      if (!user) {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Failed to create user" });
      }

      // Enforce single session per user (invalidate any existing sessions)
      await db.delete(sessions).where(eq(sessions.userId, user.id)).run();

      const token = jwt.sign(
        { userId: user.id, jti: randomUUID() },
        process.env.JWT_SECRET || "temporary-secret-for-interview",
        { expiresIn: "7d" },
      );

      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + 7);

      await db.insert(sessions).values({
        userId: user.id,
        token,
        expiresAt: expiresAt.toISOString(),
      });

      const cookie = cookieForSession(token, 60 * 60 * 24 * 7);
      if ("setHeader" in ctx.res) {
        ctx.res.setHeader("Set-Cookie", cookie);
      } else {
        (ctx.res as Headers).set("Set-Cookie", cookie);
      }

      const { password, ssn, ...safeUser } = user as any;
      return { user: safeUser, token };
    }),

  login: publicProcedure
    .input(
      z.object({
        email: z
          .string()
          .email()
          .transform((v) => normalizeEmail(v)),
        password: z.string(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const user = await db.select().from(users).where(eq(users.email, input.email)).get();

      if (!user) {
        throw new TRPCError({ code: "UNAUTHORIZED", message: "Invalid credentials" });
      }

      const validPassword = await bcrypt.compare(input.password, user.password);
      if (!validPassword) {
        throw new TRPCError({ code: "UNAUTHORIZED", message: "Invalid credentials" });
      }

      // Enforce single session per user
      await db.delete(sessions).where(eq(sessions.userId, user.id)).run();

      const token = jwt.sign({ userId: user.id }, process.env.JWT_SECRET || "temporary-secret-for-interview", {
        expiresIn: "7d",
      });

      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + 7);

      await db.insert(sessions).values({
        userId: user.id,
        token,
        expiresAt: expiresAt.toISOString(),
      });

      const cookie = cookieForSession(token, 60 * 60 * 24 * 7);
      if ("setHeader" in ctx.res) {
        ctx.res.setHeader("Set-Cookie", cookie);
      } else {
        (ctx.res as Headers).set("Set-Cookie", cookie);
      }

      const { password, ssn, ...safeUser } = user as any;
      return { user: safeUser, token };
    }),

  logout: publicProcedure.mutation(async ({ ctx }) => {
    // Extract token from cookie
    let token: string | undefined;
    if ("cookies" in ctx.req) {
      token = (ctx.req as any).cookies.session;
    } else {
      const cookieHeader = ctx.req.headers.get?.("cookie") || (ctx.req.headers as any).cookie;
      token = cookieHeader
        ?.split("; ")
        .find((c: string) => c.startsWith("session="))
        ?.split("=")[1];
    }

    let deleted = 0;
    if (token) {
      const res = await db.delete(sessions).where(eq(sessions.token, token)).run();
      deleted = (res as any).changes ?? 0;
    }

    const clearCookie = cookieForSession("", 0);
    if ("setHeader" in ctx.res) {
      ctx.res.setHeader("Set-Cookie", clearCookie);
    } else {
      (ctx.res as Headers).set("Set-Cookie", clearCookie);
    }

    return {
      success: deleted > 0,
      message: deleted > 0 ? "Logged out successfully" : "No active session",
    };
  }),
});
