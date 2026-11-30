/**
 * Table — Blueprint 7.7 component rules:
 * - Sticky header, right-aligned tabular numerals, 36px default rows, keyboard row navigation.
 * - Optional sticky totals row; plain-text empty state with one sentence and one button.
 */
import type { JSX, KeyboardEvent, ReactNode } from "react";
import { Button } from "./Button.js";

export interface TableColumn<T> {
  readonly key: string;
  readonly header: string;
  readonly numeric?: boolean;
  readonly render: (row: T) => ReactNode;
}

export interface TableProps<T> {
  readonly columns: readonly TableColumn<T>[];
  readonly rows: readonly T[];
  readonly getRowId: (row: T) => string;
  readonly selectedRowId?: string;
  readonly onSelectRow?: (rowId: string) => void;
  readonly totalsRow?: Readonly<Record<string, ReactNode>>;
  readonly emptySentence?: string;
  readonly emptyActionLabel?: string;
  readonly onEmptyAction?: () => void;
  readonly caption?: string;
}

export function Table<T>({
  columns,
  rows,
  getRowId,
  selectedRowId,
  onSelectRow,
  totalsRow,
  emptySentence = "No records found.",
  emptyActionLabel,
  onEmptyAction,
  caption,
}: TableProps<T>): JSX.Element {
  if (rows.length === 0) {
    return (
      <div className="mp-table-wrap">
        <div className="mp-empty">
          <p className="mp-banner-body">{emptySentence}</p>
          {emptyActionLabel && onEmptyAction ? (
            <Button variant="primary" onClick={onEmptyAction}>
              {emptyActionLabel}
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  function handleRowKeyDown(event: KeyboardEvent<HTMLTableRowElement>, index: number): void {
    if (!onSelectRow) return;
    if (event.key === "ArrowDown" && index + 1 < rows.length) {
      event.preventDefault();
      const next = rows[index + 1];
      if (next) onSelectRow(getRowId(next));
    } else if (event.key === "ArrowUp" && index > 0) {
      event.preventDefault();
      const prev = rows[index - 1];
      if (prev) onSelectRow(getRowId(prev));
    }
  }

  return (
    <div className="mp-table-wrap">
      <table className="mp-table">
        {caption ? <caption>{caption}</caption> : null}
        <thead>
          <tr>
            {columns.map((col) => (
              <th key={col.key} scope="col" data-numeric={col.numeric ? "true" : undefined}>
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, idx) => {
            const id = getRowId(row);
            const selected = selectedRowId === id;
            return (
              <tr
                key={id}
                tabIndex={0}
                data-selected={selected ? "true" : undefined}
                aria-selected={selected}
                onClick={() => onSelectRow?.(id)}
                onKeyDown={(e) => handleRowKeyDown(e, idx)}
              >
                {columns.map((col) => (
                  <td
                    key={col.key}
                    data-numeric={col.numeric ? "true" : undefined}
                    dir={col.numeric ? "ltr" : undefined}
                  >
                    {col.render(row)}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
        {totalsRow ? (
          <tfoot>
            <tr>
              {columns.map((col) => (
                <td
                  key={col.key}
                  data-numeric={col.numeric ? "true" : undefined}
                  dir={col.numeric ? "ltr" : undefined}
                >
                  {totalsRow[col.key] ?? ""}
                </td>
              ))}
            </tr>
          </tfoot>
        ) : null}
      </table>
    </div>
  );
}
