/**
 * Zero-dependency CSV, OOXML (.xlsx), and PDF 1.4 tabular report exporters + .xlsx/.csv parser.
 * Used across Phase 1D Reports & Full Export and Phase 2 Bulk Item Import (Scenario 11).
 */
import { createZipBuffer, readZipBuffer } from "./zip.js";

export interface ExportColumn {
  readonly key: string;
  readonly label: string;
  readonly numeric?: boolean;
}

export type ExportRow = Readonly<Record<string, string>>;

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}

export function exportTabularCsv(
  columns: readonly ExportColumn[],
  rows: readonly ExportRow[],
  totalsRow?: ExportRow | null,
): string {
  const lines: string[] = [];
  lines.push(columns.map((c) => escapeCsvCell(c.label)).join(","));
  for (const row of rows) {
    lines.push(columns.map((c) => escapeCsvCell(row[c.key] ?? "")).join(","));
  }
  if (totalsRow) {
    lines.push(columns.map((c) => escapeCsvCell(totalsRow[c.key] ?? "")).join(","));
  }
  // UTF-8 BOM ensures Excel opens Urdu + English cells cleanly without mojibake
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function unescapeXml(text: string): string {
  return text
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
}

function columnIndexToLetters(colZeroBased: number): string {
  let n = colZeroBased + 1;
  let letters = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function columnLettersToIndex(letters: string): number {
  let acc = 0;
  for (let i = 0; i < letters.length; i += 1) {
    acc = acc * 26 + (letters.charCodeAt(i) - 64);
  }
  return acc - 1;
}

/**
 * Generates a valid OOXML Excel (.xlsx) workbook buffer with styled headers, UTF-8 support
 * (English & Urdu), and optional totals footer row.
 */
export function exportTabularXlsx(
  sheetName: string,
  columns: readonly ExportColumn[],
  rows: readonly ExportRow[],
  totalsRow?: ExportRow | null,
): Buffer {
  const safeSheet =
    sheetName
      .replace(/[\\/*?:[\]]/g, " ")
      .trim()
      .slice(0, 31) || "Report";
  const allRows: { readonly cells: readonly string[]; readonly style: number }[] = [
    { cells: columns.map((c) => c.label), style: 1 },
    ...rows.map((r) => ({ cells: columns.map((c) => r[c.key] ?? ""), style: 0 })),
  ];
  if (totalsRow) {
    allRows.push({ cells: columns.map((c) => totalsRow[c.key] ?? ""), style: 1 });
  }

  const sheetRowsXml = allRows
    .map((r, rIdx) => {
      const rowNum = rIdx + 1;
      const cellsXml = r.cells
        .map((val, cIdx) => {
          const ref = `${columnIndexToLetters(cIdx)}${rowNum}`;
          const colSpec = columns[cIdx];
          const isPlainNum = rIdx > 0 && colSpec?.numeric && /^-?\d+(\.\d+)?$/.test(val.trim());
          if (isPlainNum) {
            return `<c r="${ref}" s="${r.style}"><v>${escapeXml(val.trim())}</v></c>`;
          }
          return `<c r="${ref}" t="inlineStr" s="${r.style}"><is><t xml:space="preserve">${escapeXml(val)}</t></is></c>`;
        })
        .join("");
      return `<row r="${rowNum}">${cellsXml}</row>`;
    })
    .join("");

  const colsXml = columns
    .map((c, idx) => {
      const w = Math.max(12, Math.min(38, c.label.length + 6));
      return `<col min="${idx + 1}" max="${idx + 1}" width="${w}" customWidth="1"/>`;
    })
    .join("");

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="${escapeXml(safeSheet)}" sheetId="1" r:id="rId1"/></sheets>
</workbook>`;

  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><name val="Calibri"/></font>
  </fonts>
  <fills count="2">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
  </fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
  </cellXfs>
</styleSheet>`;

  const worksheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <cols>${colsXml}</cols>
  <sheetData>${sheetRowsXml}</sheetData>
</worksheet>`;

  return createZipBuffer([
    { name: "[Content_Types].xml", data: contentTypes },
    { name: "_rels/.rels", data: rootRels },
    { name: "xl/workbook.xml", data: workbook },
    { name: "xl/_rels/workbook.xml.rels", data: workbookRels },
    { name: "xl/styles.xml", data: styles },
    { name: "xl/worksheets/sheet1.xml", data: worksheet },
  ]);
}

/**
 * Parses rows from an OOXML .xlsx buffer (supports inlineStr, sharedStrings, and numeric cells).
 */
export function parseXlsxRows(buffer: Buffer): string[][] {
  const entries = readZipBuffer(buffer);
  const sharedEntry = entries.find((e) => e.name === "xl/sharedStrings.xml");
  const sharedStrings: string[] = [];
  if (sharedEntry) {
    const xml = sharedEntry.data.toString("utf8");
    const siRegex = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
    let siMatch: RegExpExecArray | null;
    while ((siMatch = siRegex.exec(xml)) !== null) {
      const inner = siMatch[1] ?? "";
      const parts: string[] = [];
      const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
      let tMatch: RegExpExecArray | null;
      while ((tMatch = tRegex.exec(inner)) !== null) {
        parts.push(unescapeXml(tMatch[1] ?? ""));
      }
      sharedStrings.push(parts.join(""));
    }
  }

  const sheetEntry =
    entries.find((e) => e.name === "xl/worksheets/sheet1.xml") ??
    entries.find((e) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(e.name));
  if (!sheetEntry) {
    throw new Error("Invalid XLSX workbook: worksheet XML was not found.");
  }

  const sheetXml = sheetEntry.data.toString("utf8");
  const rows: string[][] = [];
  const rowRegex = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rowMatch: RegExpExecArray | null;
  while ((rowMatch = rowRegex.exec(sheetXml)) !== null) {
    const rowBody = rowMatch[1] ?? "";
    const rowValues: string[] = [];
    const cellRegex = /<c\b([^>]*)>([\s\S]*?)<\/c>/g;
    let cellMatch: RegExpExecArray | null;
    while ((cellMatch = cellRegex.exec(rowBody)) !== null) {
      const attrs = cellMatch[1] ?? "";
      const body = cellMatch[2] ?? "";
      const refMatch = /r="([A-Z]+)\d+"/i.exec(attrs);
      const colIdx = refMatch?.[1]
        ? columnLettersToIndex(refMatch[1].toUpperCase())
        : rowValues.length;
      const typeMatch = /t="([^"]+)"/i.exec(attrs);
      const cellType = typeMatch?.[1] ?? "";

      let value: string;
      if (cellType === "inlineStr") {
        const tMatch = /<t\b[^>]*>([\s\S]*?)<\/t>/.exec(body);
        value = unescapeXml(tMatch?.[1] ?? "");
      } else if (cellType === "s") {
        const vMatch = /<v>([\s\S]*?)<\/v>/.exec(body);
        const idx = parseInt(vMatch?.[1] ?? "-1", 10);
        value = idx >= 0 && idx < sharedStrings.length ? (sharedStrings[idx] ?? "") : "";
      } else {
        const vMatch = /<v>([\s\S]*?)<\/v>/.exec(body);
        value = unescapeXml(vMatch?.[1] ?? "");
      }

      while (rowValues.length < colIdx) rowValues.push("");
      rowValues[colIdx] = value;
    }
    rows.push(rowValues);
  }
  return rows;
}

/**
 * RFC 4180 CSV parser handling quoted fields, escaped quotes, and UTF-8 BOM.
 */
export function parseCsvRows(rawText: string): string[][] {
  const text = rawText.startsWith("\uFEFF") ? rawText.slice(1) : rawText;
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      currentRow.push(field);
      field = "";
    } else if (ch === "\r") {
      if (text[i + 1] === "\n") i += 1;
      currentRow.push(field);
      rows.push(currentRow);
      currentRow = [];
      field = "";
    } else if (ch === "\n") {
      currentRow.push(field);
      rows.push(currentRow);
      currentRow = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || currentRow.length > 0) {
    currentRow.push(field);
    rows.push(currentRow);
  }
  return rows;
}

// ============================================================================
// Pure-TS Standards-Compliant Multi-Page PDF 1.4 Writer
// ============================================================================

function pdfEscape(text: string): string {
  return text
    .replace(/[^\x20-\x7e]/g, " ")
    .replaceAll("\\", "\\\\")
    .replaceAll("(", "\\(")
    .replaceAll(")", "\\)");
}

export function exportTabularPdf(
  title: string,
  subtitle: string,
  columns: readonly ExportColumn[],
  rows: readonly ExportRow[],
  totalsRow?: ExportRow | null,
): Buffer {
  const maxCols = Math.max(1, columns.length);
  const pageW = 595; // A4 portrait pts
  const pageH = 842;
  const padX = 36;
  const usableW = pageW - padX * 2;
  const colW = Math.floor(usableW / maxCols);
  const maxCharsPerCol = Math.max(6, Math.floor(colW / 5.4));

  const formatLine = (cells: readonly string[]): string =>
    cells
      .map((val, idx) => {
        const clean = val.replace(/[^\x20-\x7e]/g, " ").trim();
        const clipped =
          clean.length > maxCharsPerCol
            ? `${clean.slice(0, Math.max(1, maxCharsPerCol - 1))}.`
            : clean;
        return columns[idx]?.numeric
          ? clipped.padStart(maxCharsPerCol, " ")
          : clipped.padEnd(maxCharsPerCol, " ");
      })
      .join(" ");

  const allLines: { readonly text: string; readonly bold?: boolean }[] = [];
  allLines.push({ text: formatLine(columns.map((c) => c.label)), bold: true });
  allLines.push({ text: "-".repeat(Math.min(100, columns.length * (maxCharsPerCol + 1))) });
  for (const row of rows) {
    allLines.push({ text: formatLine(columns.map((c) => row[c.key] ?? "")) });
  }
  if (totalsRow) {
    allLines.push({ text: "=".repeat(Math.min(100, columns.length * (maxCharsPerCol + 1))) });
    allLines.push({ text: formatLine(columns.map((c) => totalsRow[c.key] ?? "")), bold: true });
  }

  const linesPerPage = 48;
  const pageChunks: (typeof allLines)[] = [];
  for (let i = 0; i < Math.max(1, allLines.length); i += linesPerPage) {
    pageChunks.push(allLines.slice(i, i + linesPerPage));
  }

  // Object layout:
  // 1: Catalog, 2: Pages, 3: Courier font, 4: Courier-Bold font
  // For each page p (0..N-1): contentObj = 5 + p*2, pageObj = 6 + p*2
  const objects: string[] = [];
  const pageIds: number[] = [];

  for (let p = 0; p < pageChunks.length; p += 1) {
    pageIds.push(6 + p * 2);
  }

  objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>\nendobj\n`,
  );
  objects.push("3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj\n");
  objects.push("4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold >>\nendobj\n");

  for (let p = 0; p < pageChunks.length; p += 1) {
    const chunk = pageChunks[p] ?? [];
    const cmds: string[] = [];
    cmds.push("BT");
    cmds.push(`/F2 13 Tf ${padX} ${pageH - 42} Td (${pdfEscape(title)}) Tj`);
    cmds.push(`/F1 9 Tf 0 -16 Td (${pdfEscape(subtitle)}) Tj`);
    cmds.push(`0 -18 Td`);

    for (const line of chunk) {
      cmds.push(`${line.bold ? "/F2" : "/F1"} 8 Tf (${pdfEscape(line.text)}) Tj 0 -13 Td`);
    }
    cmds.push("ET");
    cmds.push(
      `BT /F1 8 Tf ${padX} 24 Td (Mart POS Platform - Page ${p + 1} of ${pageChunks.length}) Tj ET`,
    );

    const stream = cmds.join("\n");
    const contentId = 5 + p * 2;
    const pageId = 6 + p * 2;
    objects.push(
      `${contentId} 0 obj\n<< /Length ${Buffer.byteLength(stream, "ascii")} >>\nstream\n${stream}\nendstream\nendobj\n`,
    );
    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`,
    );
  }

  let body = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, "ascii"));
    body += obj;
  }

  const xrefPos = Buffer.byteLength(body, "ascii");
  body += `xref\n0 ${objects.length + 1}\n`;
  body += "0000000000 65535 f \n";
  for (let i = 1; i <= objects.length; i += 1) {
    body += `${String(offsets[i] ?? 0).padStart(10, "0")} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;

  return Buffer.from(body, "ascii");
}
