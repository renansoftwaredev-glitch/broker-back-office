import { Fragment, type ReactNode } from "react";
import { cn } from "cn";

/** Where a column's cell goes under 768 px: the title line, beside it on the right, on the meta line, on its own line below, or nowhere. */
export type PhonePlace = "title" | "aside" | "meta" | "below" | "hide";

export type DataColumn<T> = {
  header: ReactNode;
  cell: (row: T) => ReactNode;
  phone: PhonePlace;
  num?: boolean; // right-aligned figures
  unit?: string | ((row: T) => string); // said after the value on the meta line only ("6 leads", "1 lead"); the column heading says it on a wide screen
  className?: string;
  wrapHeader?: boolean; // a long heading may take two lines, so a narrow figure column stays narrow (Task 98-3 review m7)
};

// A table on a wide screen and stacked rows under 768 px (Task 98-1d, audit S1; the pattern the workflows list uses): the title cell
// first, an aside on its right, the meta cells on one line, the "below" cells under them, and the rest hidden. The table keeps its roles
// (given in the markup, as display changes drop them in some browsers), so a screen reader still reads it as a table. The first column is
// the row header. `caption` names the table. `bare`: it already sits in a card (Contacts' toolbar card), so it draws none of its own. A row
// whose title cell holds a link with the class `row-link` is a link as a whole (Task 98-2a: the stretched name link, globals.css).
// `span` (Task 98-3a): a row with nothing to show in its other columns says so once, in one cell across them ("No submissions in this
// period."), instead of the same words in every column; on a phone that cell is the meta line.
// `group` (Task 98-4c): rows in a row of the same group (the Audit log's day) sit under one heading row ("Today, Oct 17, 2026"), a header
// cell across every column, so a screen reader hears it as the heading of the rows under it.
export function DataList<T>({ caption, rows, rowKey, columns, className, bare = false, span, group }: {
  caption: string;
  rows: T[];
  rowKey: (row: T) => string | number;
  columns: DataColumn<T>[];
  className?: string;
  bare?: boolean;
  span?: (row: T) => ReactNode | null;
  group?: (row: T) => string;
}) {
  return (
    // bare: no scroll box of its own, so its header can stick to the top of the window (the card around it clips; Contacts)
    <div className={cn(bare ? "relative" : "card relative overflow-x-auto max-md:overflow-x-visible", className)}>
      <table role="table" className="data-table data-list">
        <caption className="sr-only">{caption}</caption>
        <thead role="rowgroup">
          <tr role="row">
            {columns.map((column, i) => (
              <th key={i} scope="col" role="columnheader" className={cn(column.num && "num", column.wrapHeader && "whitespace-normal")}>{column.header}</th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map((row, at) => {
            const across = span?.(row) ?? null;
            const shown = across === null ? columns : columns.slice(0, 1);
            const heading = group?.(row);
            return (
              <Fragment key={rowKey(row)}>
                {heading !== undefined && (at === 0 || group?.(rows[at - 1]!) !== heading) && (
                  <tr role="row" data-group="">
                    <th role="columnheader" scope="colgroup" colSpan={columns.length}>{heading}</th>
                  </tr>
                )}
                <tr role="row">
                  {shown.map((column, i) => {
                    const content = (
                      <>
                        {column.cell(row)}
                        {column.unit && <span className="font-normal text-muted-foreground md:hidden">{` ${typeof column.unit === "function" ? column.unit(row) : column.unit}`}</span>}
                      </>
                    );
                    const props = { "data-phone": column.phone, className: cn(column.num && "num", column.className) };
                    return i === 0 ? (
                      <th key={i} scope="row" role="rowheader" {...props}>{content}</th>
                    ) : (
                      <td key={i} role="cell" {...props}>{content}</td>
                    );
                  })}
                  {across !== null && (
                    <td role="cell" colSpan={columns.length - 1} data-phone="meta" className="text-muted-foreground max-md:font-normal">
                      {across}
                    </td>
                  )}
                </tr>
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
