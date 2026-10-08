import { redirect } from "next/navigation";
import { parseId } from "@/lib/data/load";

export default async function SettingsPage({ params }: PageProps<"/clients/[clientId]/settings">) {
  redirect(`/clients/${parseId((await params).clientId)}/settings/locations`);
}
