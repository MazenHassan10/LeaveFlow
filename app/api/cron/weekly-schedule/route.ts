import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/src/lib/cron-auth";
import { sendWeeklySchedules } from "@/src/lib/weekly-schedule";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  return NextResponse.json(await sendWeeklySchedules());
}
