import { SettingsSections } from "@/components/client-sections";
import { parseId } from "@/lib/data/load";

export default async function SettingsLayout({ children, params }: LayoutProps<"/clients/[clientId]/settings">) {
  const clientId = parseId((await params).clientId);
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">Settings</h1>
      <SettingsSections clientId={clientId} />
      {children}
    </div>
  );
}
