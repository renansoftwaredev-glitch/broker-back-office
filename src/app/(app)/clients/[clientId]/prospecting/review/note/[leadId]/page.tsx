import { PageHeader } from "@/components/page-header";
import { LinkedInTasks } from "@/components/prospecting/editor/linkedin-tasks";
import type { Structure } from "@/components/prospecting/editor/ops";
import { type Problem, StructuredEditor } from "@/components/prospecting/editor/structured-editor";
import { parseId } from "@/lib/data/load";
import { loadNoteEditor, loadNotes, NOTE_MAX } from "@/lib/outreach/review";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";
import { scopedDb } from "@/lib/sync/scoped-db";

export const metadata = { title: "LinkedIn note" };

// A lead's LinkedIn note (Task R6b-4; spec "Voice, LinkedIn"): built the structured way (phrases and sentences tied to facts, at most 300
// characters), checked like an email (the Rules check as you type, the Fact check on Save), with the profile link a person typed; then the
// task: Copy, Mark sent once both checks pass, Log reply once sent. Trifecta's own account only.
export default async function NotePage({ params }: PageProps<"/clients/[clientId]/prospecting/review/note/[leadId]">) {
  const { clientId: rawClient, leadId: rawLead } = await params;
  const clientId = parseId(rawClient);
  const leadId = parseId(rawLead);
  const supabase = await createServerSupabase();
  const [note, notes] = await Promise.all([loadNoteEditor(supabase, scopedDb(createAdminSupabase(), clientId), clientId, leadId), loadNotes(supabase, clientId, leadId)]);
  const base = `/clients/${clientId}/prospecting/review`;
  const task = notes; // this lead's note, replied or not
  return (
    <div className="flex flex-col gap-6">
      <PageHeader back={{ href: base, label: "To review" }} title={`LinkedIn note to ${note.name}`}
        intro="A note you send on LinkedIn yourself, at most 300 characters, built from phrases and sentences tied to this lead's facts." />
      {note.noContact ? (
        <p className="card p-5 text-sm">This lead has no contact yet. Its note can be written once it reaches Ready to approve.</p>
      ) : (
        <section aria-label="The note's sentences" className="card min-w-0 p-5 max-md:p-4">
          <StructuredEditor
            mode="note" clientId={clientId} leadId={leadId} structure={note.structure as Structure} facts={note.facts} phrases={note.phrases} subjects={[]}
            problems={note.problems as Problem[]} fact={note.fact} factReasons={note.factReasons} passed={note.passed} profileUrl={note.profileUrl} noteMax={NOTE_MAX}
            sent={note.sent} saved={note.saved} notOffered={note.notOffered}
          />
        </section>
      )}
      {task.length > 0 && <LinkedInTasks clientId={clientId} notes={task} editHref={`${base}/note`} title={false} />}
    </div>
  );
}
