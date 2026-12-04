import { redirect } from "next/navigation";
import { getDeskPath } from "@/lib/broker/desk";

export const metadata = { title: "Funding desk" };

// Broker P0 (spec §5.2): one broker copy holds one funding client, so the client list opens its funding desk.
export default async function ClientsPage() {
  redirect(await getDeskPath());
}
