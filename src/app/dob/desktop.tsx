"use client";

import { AppShell } from "@/components/AppShell";
import { Card } from "@/components/ui";
import { DobForm } from "./dob-form";

/** Desktop lane of /dob. */
export default function DobPage() {
  return (
    <AppShell width="narrow">
      <Card className="mx-auto w-full max-w-sm">
        <DobForm lane="web" />
      </Card>
    </AppShell>
  );
}
