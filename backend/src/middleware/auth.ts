import { Request, Response, NextFunction } from "express";
import { createClient } from "@supabase/supabase-js";

// Local single-user desktop mode: no GoTrue. The Electron supervisor sets
// LOCAL_MODE=1 and (optionally) LOCAL_USER_ID/LOCAL_USER_EMAIL. We then trust
// every request as the one seeded local user instead of verifying a token.
const LOCAL_MODE =
  process.env.LOCAL_MODE === "1" || process.env.LOCAL_MODE === "true";
const LOCAL_USER_ID =
  process.env.LOCAL_USER_ID ?? "00000000-0000-4000-8000-000000000001";
const LOCAL_USER_EMAIL =
  process.env.LOCAL_USER_EMAIL ?? "local@mike.localhost";

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  if (LOCAL_MODE) {
    res.locals.userId = LOCAL_USER_ID;
    res.locals.userEmail = LOCAL_USER_EMAIL;
    res.locals.token = "";
    next();
    return;
  }
  const auth = req.headers.authorization ?? "";
  if (!auth.startsWith("Bearer ")) {
    res.status(401).json({ detail: "Missing or invalid Authorization header" });
    return;
  }
  const token = auth.slice(7).trim();

  const supabaseUrl = process.env.SUPABASE_URL ?? "";
  const serviceKey = process.env.SUPABASE_SECRET_KEY ?? "";

  if (!supabaseUrl || !serviceKey) {
    res.status(500).json({ detail: "Server auth is not configured" });
    return;
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false },
  });
  const { data } = await admin.auth.getUser(token);
  if (!data.user) {
    res.status(401).json({ detail: "Invalid or expired token" });
    return;
  }

  res.locals.userId = data.user.id;
  res.locals.userEmail = data.user.email?.toLowerCase() ?? "";
  res.locals.token = token;
  next();
}
