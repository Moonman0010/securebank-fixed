import { initTRPC, TRPCError } from "@trpc/server";
import { CreateNextContextOptions } from "@trpc/server/adapters/next";
import { FetchCreateContextFnOptions } from "@trpc/server/adapters/fetch";
import jwt from "jsonwebtoken";
import { db } from "@/lib/db";
import { sessions, users } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

export async function createContext(opts: CreateNextContextOptions | FetchCreateContextFnOptions) {
  // Handle different adapter types
  let req: any;
  let res: any;

  if ("req" in opts && "res" in opts) {
    req = opts.req;
    res = opts.res;
  } else {
    req = opts.req;
    res = opts.resHeaders;
  }

  // Read cookies (Pages Router or App Router / fetch adapter)
  let cookieHeader = "";
  if (req.headers?.cookie) {
    cookieHeader = req.headers.cookie;
  } else if (req.headers?.get) {
    cookieHeader = req.headers.get("cookie") || "";
  }

  const cookiesObj = Object.fromEntries(
    cookieHeader
      .split("; ")
      .filter(Boolean)
      .map((c: string) => {
        const [key, ...val] = c.split("=");
        return [key, val.join("=")];
      })
  );

  const token: string | undefined = cookiesObj.session;

  let user = null;
  if (token) {
    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET || "temporary-secret-for-interview") as {
        userId: number;
      };

      const session = await db.select().from(sessions).where(eq(sessions.token, token)).get();
      if (session) {
        const now = new Date();
        const expiry = new Date(session.expiresAt);

        // PERF-403: treat sessions expiring very soon as invalid (clock skew / edge risk)
        const isValid = expiry.getTime() > now.getTime() + 60_000;

        if (session.userId === decoded.userId && isValid) {
          user = await db.select().from(users).where(eq(users.id, decoded.userId)).get();
        }
      }
    } catch {
      // Invalid token
    }
  }

  return { user, req, res };
}

export type Context = Awaited<ReturnType<typeof createContext>>;

const t = initTRPC.context<Context>().create();

export const router = t.router;
export const publicProcedure = t.procedure;
export const protectedProcedure = t.procedure.use(async ({ ctx, next }) => {
  if (!ctx.user) {
    throw new TRPCError({ code: "UNAUTHORIZED" });
  }

  return next({
    ctx: {
      ...ctx,
      user: ctx.user,
    },
  });
});
