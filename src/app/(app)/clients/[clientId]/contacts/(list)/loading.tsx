import { Bar, Filters, PageSkeleton, Rows } from "@/components/page-skeleton";
import { INTROS } from "@/lib/page-intros";

// Task 99: shown the moment a link to this page is clicked, in its own layout, while its data loads. The list's card holds its search and
// filters above the rows, as ContactList does.
export default function Loading() {
  return (
    <PageSkeleton label="contacts" title="Contacts" intro={INTROS.contacts} actions>
      <Rows
        rows={8}
        head={
          <div className="flex flex-col gap-3 p-4">
            <Bar className="h-3 w-14" />
            <Bar className="h-9 w-72 max-w-full" />
            <Filters />
          </div>
        }
      />
    </PageSkeleton>
  );
}
