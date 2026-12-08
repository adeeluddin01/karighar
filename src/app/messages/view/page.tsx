"use client";

import { Suspense } from "react";

import { Switch } from "@/components/Lanes";
import DesktopPage from "./desktop";
import MobilePage from "./mobile";

// One lane mounts: this page fetches and subscribes, so rendering both
// would double the work — and open two realtime channels for one job.
// Suspense because both lanes read ?job= with useSearchParams, the same
// shape bookings/view uses.
export default function Page() {
  return (
    <Suspense fallback={null}>
      <Switch web={<DesktopPage />} phone={<MobilePage />} />
    </Suspense>
  );
}
