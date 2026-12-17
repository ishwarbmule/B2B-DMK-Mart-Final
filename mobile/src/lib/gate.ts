/**
 * PROFILE GATE (owner rule) — the app-side mirror of the website's gate:
 * no buying until the profile is complete (identity + store location pin +
 * at least one store photo). The server enforces the same list on
 * POST /api/orders (code PROFILE_INCOMPLETE) — this helper only gives the
 * buyer an early, friendly path to fix it.
 */
import { Alert } from "react-native";
import type { Customer } from "./api";

/** true = profile OK, buying may continue. false = shown the fix dialog. */
export function profileGate(customer: Customer | null | undefined, goEditProfile?: () => void): boolean {
  if (!customer) return true; // not logged in — auth gates handle that elsewhere
  if (customer.profileComplete !== false) return true;
  const missing = (customer.missingProfile ?? []).join(", ");
  Alert.alert(
    "Complete your profile first",
    `Ordering unlocks once your profile is complete.${missing ? `\n\nMissing: ${missing}` : ""}\n\nOpen My Account → Edit Profile to finish it.`,
    goEditProfile
      ? [{ text: "Later", style: "cancel" }, { text: "Complete now", onPress: goEditProfile }]
      : [{ text: "OK" }],
  );
  return false;
}
