import { BULK_IMPORT_CONFIG } from "@/lib/config";

export interface CsvImportRow {
  rowNumber: number;
  url: string;
  alias?: string;
  title?: string;
  tags?: string[];
  expires_at?: string;
}

export type CsvParseResult =
  | {
      ok: true;
      rows: CsvImportRow[];
      totalRows: number;
      headers: string[];
    }
  | {
      ok: false;
      code: string;
      message: string;
    };

export interface ImportRowReport {
  rowNumber: number;
  url: string;
  alias: string | null;
  status: "created" | "skipped" | "error";
  code?: string;
  shortUrl?: string;
  reason?: string;
}

/**
 * Neutralizes spreadsheet formula injection (`=`, `+`, `-`, `@`, tab, CR) and
 * RFC-4180 quotes CSV fields safely.
 */
export function escapeCsvField(raw: unknown): string {
  if (raw === null || raw === undefined) return "";
  let str = String(raw);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (
    str.includes(",") ||
    str.includes('"') ||
    str.includes("\n") ||
    str.includes("\r")
  ) {
    return `"${str.replaceAll('"', '""')}"`;
  }
  return str;
}

/**
 * RFC-4180 CSV parser supporting UTF-8 BOM, CRLF/LF newlines, quoted cells,
 * and escaped double quotes (`""`).
 */
export function parseRawCsvMatrix(input: string): string[][] {
  // Strip UTF-8 BOM if present
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\r") {
      row.push(cell);
      cell = "";
      rows.push(row);
      row = [];
      if (text[i + 1] === "\n") {
        i += 1;
      }
    } else if (ch === "\n") {
      row.push(cell);
      cell = "";
      rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  // Drop completely empty trailing lines
  return rows.filter((r) => r.some((v) => v.trim().length > 0));
}

/**
 * Parses a CSV file for bulk link import with columns:
 * `url,alias,title,tags,expires_at`
 */
export function parseImportCsv(
  csvText: string,
  options?: { maxRows?: number },
): CsvParseResult {
  const maxRows = options?.maxRows ?? BULK_IMPORT_CONFIG.maxRows;
  const matrix = parseRawCsvMatrix(csvText);

  if (matrix.length === 0) {
    return {
      ok: false,
      code: "EMPTY_CSV",
      message: "The CSV file is empty.",
    };
  }

  const rawHeaders = matrix[0]!.map((h) => h.trim().toLowerCase());
  const urlIdx = rawHeaders.indexOf("url");
  if (urlIdx === -1) {
    return {
      ok: false,
      code: "MISSING_URL_COLUMN",
      message: 'CSV header must include a "url" column.',
    };
  }

  const aliasIdx = rawHeaders.indexOf("alias");
  const titleIdx = rawHeaders.indexOf("title");
  const tagsIdx = rawHeaders.indexOf("tags");
  const expiresIdx = rawHeaders.indexOf("expires_at");

  const dataRows = matrix.slice(1);
  if (dataRows.length === 0) {
    return {
      ok: false,
      code: "NO_DATA_ROWS",
      message: "CSV contains a header row but no link rows.",
    };
  }

  if (dataRows.length > maxRows) {
    return {
      ok: false,
      code: "TOO_MANY_ROWS",
      message: `CSV has ${dataRows.length.toLocaleString()} rows, exceeding the maximum of ${maxRows.toLocaleString()} rows per import.`,
    };
  }

  const rows: CsvImportRow[] = dataRows.map((cols, idx) => {
    const rawTags = tagsIdx >= 0 ? (cols[tagsIdx] ?? "").trim() : "";
    const parsedTags = rawTags
      ? rawTags
          .split(/[;|,]/)
          .map((t) => t.trim())
          .filter(Boolean)
          .slice(0, 20)
      : undefined;

    const aliasVal = aliasIdx >= 0 ? (cols[aliasIdx] ?? "").trim() : "";
    const titleVal = titleIdx >= 0 ? (cols[titleIdx] ?? "").trim() : "";
    const expiresVal = expiresIdx >= 0 ? (cols[expiresIdx] ?? "").trim() : "";

    return {
      rowNumber: idx + 2, // 1-indexed including header row
      url: (cols[urlIdx] ?? "").trim(),
      ...(aliasVal ? { alias: aliasVal } : {}),
      ...(titleVal ? { title: titleVal } : {}),
      ...(parsedTags && parsedTags.length > 0 ? { tags: parsedTags } : {}),
      ...(expiresVal ? { expires_at: expiresVal } : {}),
    };
  });

  return {
    ok: true,
    rows,
    totalRows: rows.length,
    headers: rawHeaders,
  };
}

export function buildImportTemplateCsv(): string {
  return [
    "url,alias,title,tags,expires_at",
    'https://example.com/launch,spring-launch,"Spring Launch","marketing;launch",2027-12-31T23:59:59Z',
    'https://example.com/pricing,,"Pricing Page","sales",',
    'https://example.com/docs,product-docs,"API Documentation","docs;dev",',
  ].join("\n");
}

export function buildErrorReportCsv(results: ImportRowReport[]): string {
  const header = "row,url,alias,status,code,short_url,reason";
  const lines = results
    .filter((r) => r.status !== "created")
    .map((r) =>
      [
        r.rowNumber,
        r.url,
        r.alias ?? "",
        r.status,
        r.code ?? "",
        r.shortUrl ?? "",
        r.reason ?? "",
      ]
        .map(escapeCsvField)
        .join(","),
    );
  return [header, ...lines].join("\n");
}

