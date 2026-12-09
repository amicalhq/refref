"use client";
import type { ReactNode } from "react";
import { Button } from "@refref/ui/components/ui/button";
export function recordText(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object")
    return JSON.stringify(
      value,
      (_key, item: unknown) =>
        typeof item === "bigint" ? item.toString() : item,
      2,
    );
  // Objects returned above, but TypeScript narrows `value` only to `{}`.
  // eslint-disable-next-line @typescript-eslint/no-base-to-string
  return String(value);
}
export function RecordsTable<T extends { id: string }>({
  rows,
  columns,
}: {
  rows: T[];
  columns: { label: string; value: (row: T) => ReactNode }[];
}) {
  if (!rows.length)
    return <p className="py-6 text-muted-foreground">No records yet.</p>;
  return (
    <div className="overflow-auto rounded-lg border">
      <table className="w-full text-left text-sm">
        <thead>
          <tr>
            {columns.map((c) => (
              <th className="p-3" key={c.label}>
                {c.label}
              </th>
            ))}
            <th className="p-3">Details</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr className="border-t" key={row.id}>
              {columns.map((c) => (
                <td className="p-3" key={c.label}>
                  {c.value(row)}
                </td>
              ))}
              <td className="p-3">
                <details>
                  <summary className="cursor-pointer">View record</summary>
                  <pre className="max-w-xl overflow-auto p-3 text-xs">
                    {recordText(row)}
                  </pre>
                </details>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function RecordPager({
  offset,
  count,
  onChange,
}: {
  offset: number;
  count: number;
  onChange: (offset: number) => void;
}) {
  return (
    <div className="flex items-center gap-3">
      <Button
        variant="outline"
        disabled={!offset}
        onClick={() => onChange(Math.max(0, offset - 50))}
      >
        Previous
      </Button>
      <span>Page {offset / 50 + 1}</span>
      <Button
        variant="outline"
        disabled={count < 50}
        onClick={() => onChange(offset + 50)}
      >
        Next
      </Button>
    </div>
  );
}
