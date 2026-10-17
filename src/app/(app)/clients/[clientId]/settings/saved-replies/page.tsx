import { SnippetsEditor } from "@/components/snippets-editor";
import type { Snippet } from "@/lib/conversations/inbox";
import { getClient, parseId, rows } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Saved replies" };

// Settings, Saved replies (Task R4a-2): the client's replies for "/" in the Conversations composer. Owners, admins and staff all write them
// (row-level security keeps each to the clients the member reaches).
export default async function SavedRepliesPage({ params }: PageProps<"/clients/[clientId]/settings/saved-replies">) {
  const client = await getClient(parseId((await params).clientId));
  const supabase = await createServerSupabase();
  const snippets = rows(
    await supabase.from("snippets").select("id, name, folder, body, channel").eq("client_id", client.id).order("folder", { nullsFirst: true }).order("name"),
    "load the saved replies",
  ) as Snippet[];
  return <SnippetsEditor clientId={client.id} snippets={snippets} />;
}
