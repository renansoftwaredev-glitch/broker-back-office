import { redirect } from "next/navigation";
import { getDeskPath } from "@/lib/broker/desk";

// Broker P0 (spec §5.2): a signed-in member lands on the funding desk (setup while the copy has no funding client yet).
export default async function Home() {
  redirect(await getDeskPath());
}
