import { NextResponse } from "next/server";
import { ensureCurrentYearBalances } from "@/src/lib/app-data";
import { isCronAuthorized } from "@/src/lib/cron-auth";

export const runtime = "nodejs";

// Just after midnight Pacific. Idempotent: creates the new year's balances (carrying allowances
// forward) on January 1 and does nothing on other days.
export async function GET(request: Request) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  await ensureCurrentYearBalances();
  return NextResponse.json({ ok: true });
}
