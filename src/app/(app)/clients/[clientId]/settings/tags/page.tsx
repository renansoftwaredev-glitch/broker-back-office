import { TagsEditor } from "@/components/tags-editor";
import { getClient, parseId } from "@/lib/data/load";

export const metadata = { title: "Tag settings" };

export default async function TagsSettingsPage({ params }: PageProps<"/clients/[clientId]/settings/tags">) {
  const client = await getClient(parseId((await params).clientId));
  return <TagsEditor clientId={client.id} tags={client.tag_options} />;
}
