"use client";

import { Screen, Scroll } from "@/components/kg/Screen";
import { DobForm } from "./dob-form";

/** Phone lane of /dob. No TopBar/back control on purpose — see dob-form. */
export default function DobScreen() {
  return (
    <Screen>
      <Scroll pad="plain">
        <DobForm lane="phone" />
      </Scroll>
    </Screen>
  );
}
