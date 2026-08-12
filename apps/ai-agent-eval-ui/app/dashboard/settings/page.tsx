import { ApiKeysSettings } from "@/components/settings/ApiKeysSettings";

// No server-side initial fetch here — which org's keys to show depends on
// the active-org selection in localStorage (see components/Header.tsx),
// and localStorage isn't available during server rendering. ApiKeysSettings
// resolves the active org and loads its keys itself, client-side.
export default function SettingsPage() {
  return <ApiKeysSettings />;
}
