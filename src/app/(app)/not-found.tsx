import { NotFoundContent } from "@/components/not-found-content";
import { getClients } from "@/lib/data/load";

// A page of the app that is not there, or a client the user cannot see (any notFound() below the (app) layout): shown inside the shell, in
// the app's own words (QA-1 G2). The client list is the shell's own read when the layout ran in this render, else one read of its own.
export default async function AppNotFound() {
  const { data, error } = await getClients();
  return <NotFoundContent clientIds={error ? null : (data ?? []).map((client) => client.id)} />;
}
