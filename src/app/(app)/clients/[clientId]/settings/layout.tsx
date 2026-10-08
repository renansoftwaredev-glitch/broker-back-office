import { SettingsSections } from "@/components/client-sections";
import { parseId } from "@/lib/data/load";

export default async function SettingsLayout({ children, params }: LayoutProps<"/clients/[clientId]/settings">) {
  const clientId = parseId((await params).clientId);
  return (
    <div className="flex flex-col gap-6">
      <h1 className="page-title">Settings</h1>
      <SettingsSections clientId={clientId} />
      {children}
    </div>
  );
}
