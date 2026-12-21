"use client";

import { useEffect, useState } from "react";
import { formatPacificRangeLocal } from "@/src/lib/app-time";

// Request times are always Pacific. This adds the same range in the viewer's own time zone,
// read from their device. Nothing is shown on the server, or when the viewer is on Pacific time.
export function LocalTimeRange({ date, startTime, endTime, as = "small", className, prefix = "" }: {
  date: string;
  startTime: string;
  endTime: string;
  as?: "small" | "p";
  className?: string;
  prefix?: string;
}) {
  const [timeZone, setTimeZone] = useState<string | null>(null);
  useEffect(() => {
    setTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone || null);
  }, []);
  if (!timeZone) return null;
  const range = formatPacificRangeLocal(date, startTime, endTime, timeZone);
  if (!range) return null;
  const Tag = as;
  return <Tag className={className}>{prefix}{range}</Tag>;
}
