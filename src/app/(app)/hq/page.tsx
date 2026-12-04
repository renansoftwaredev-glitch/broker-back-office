import { redirect } from "next/navigation";
import { getDeskPath } from "@/lib/broker/desk";

export const metadata = { title: "Funding desk" };

// Broker P0 (spec §5.2): no Agency HQ in the broker product; the old address opens the funding desk.
export default async function HqPage() {
  redirect(await getDeskPath());
}
