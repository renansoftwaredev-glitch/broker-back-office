import { TagsEditor } from "@/components/tags-editor";
import { canManageBilling, getClient, getMemberRoles, parseId } from "@/lib/data/load";

export const metadata = { title: "Tag settings" };

export default async function TagsSettingsPage({ params }: PageProps<"/clients/[clientId]/settings/tags">) {
  const [client, roles] = await Promise.all([getClient(parseId((await params).clientId)), getMemberRoles()]);
  // Staff: the database refuses their settings writes.
  return <TagsEditor clientId={client.id} tags={client.tag_options} readOnly={!canManageBilling(roles, client.agency_id)} />;
}
