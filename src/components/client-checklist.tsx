import { FormError } from "@/components/text-field";

export type ClientOption = { id: number; name: string };

// The clients a staff member can see: one checkbox per client of the agency, named "clientIds" (read them with FormData.getAll).
// `checked` are the ids ticked at first. The group is labelled by its legend, and its hint says what the choice does.
export function ClientChecklist({ id, clients, checked = [], error }: { id: string; clients: ClientOption[]; checked?: number[]; error?: string }) {
  return (
    <fieldset aria-describedby={`${id}-hint`} className="flex min-w-0 flex-col gap-1.5">
      <legend className="text-sm font-medium">Clients they can see</legend>
      <p id={`${id}-hint`} className="text-sm text-muted-foreground">
        Staff see and work on only these clients. Owners and admins see every client.
      </p>
      {clients.length === 0 ? (
        <p className="meta">The agency has no clients yet. Create one first, then assign it here.</p>
      ) : (
        <ul className="flex max-h-56 flex-col gap-1 overflow-y-auto rounded-md border p-2">
          {clients.map((client) => (
            <li key={client.id}>
              <label className="flex min-h-8 items-center gap-2 rounded-sm px-1 text-sm">
                <input type="checkbox" name="clientIds" value={client.id} defaultChecked={checked.includes(client.id)} className="size-4 shrink-0 accent-primary" />
                <span className="min-w-0 break-words">{client.name}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      <FormError id={`${id}-error`} message={error ?? null} />
    </fieldset>
  );
}
