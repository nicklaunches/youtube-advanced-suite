"use client";

import { useMemo } from "react";
import { type Period, parsePeriod } from "@/lib/period";
import { useParam } from "./use-params";

/** The period in the URL: `?start=YYYY-MM-DD&end=YYYY-MM-DD` when valid, else `?days=` (0 is everything stored). */
export function usePeriod(fallback = 28): Period {
  const days = useParam("days");
  const start = useParam("start");
  const end = useParam("end");
  return useMemo(() => parsePeriod({ days, start, end }, fallback), [days, start, end, fallback]);
}
