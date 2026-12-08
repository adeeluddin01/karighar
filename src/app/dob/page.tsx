"use client";

import { Suspense } from "react";
import { Switch } from "@/components/Lanes";
import DesktopPage from "./desktop";
import MobilePage from "./mobile";

// One lane mounts: this page fetches, so rendering both would double the work.
export default function Page() {
  return (
    <Suspense>
      <Switch web={<DesktopPage />} phone={<MobilePage />} />
    </Suspense>
  );
}
