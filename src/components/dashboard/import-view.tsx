"use client";

import { useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileUp,
  Loader2,
  SkipForward,
  Upload,
} from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { BULK_IMPORT_CONFIG } from "@/lib/config";
import {
  buildErrorReportCsv,
  buildImportTemplateCsv,
  parseImportCsv,
  type CsvImportRow,
  type ImportRowReport,
} from "@/lib/links/csv";

interface ImportResponse {
  summary: {
    total: number;
    created: number;
    skipped: number;
    errors: number;
  };
  results: ImportRowReport[];
}

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function ImportLinksView() {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [dragActive, setDragActive] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const [parsedRows, setParsedRows] = useState<CsvImportRow[]>([]);
  const [parseError, setParseError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [report, setReport] = useState<ImportResponse | null>(null);

  function handleFile(file: File) {
    setReport(null);
    setParseError(null);

    if (file.size > BULK_IMPORT_CONFIG.maxFileBytes) {
      setParsedRows([]);
      setFileName(file.name);
      setParseError(
        `File exceeds ${Math.round(BULK_IMPORT_CONFIG.maxFileBytes / (1024 * 1024))} MB limit.`,
      );
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === "string" ? reader.result : "";
      const res = parseImportCsv(text);
      setFileName(file.name);
      if (!res.ok) {
        setParsedRows([]);
        setParseError(res.message);
        return;
      }
      setParsedRows(res.rows);
      toast.success(`Parsed ${res.totalRows.toLocaleString()} rows from ${file.name}`);
    };
    reader.onerror = () => {
      setParseError("Could not read file.");
    };
    reader.readAsText(file, "utf-8");
  }

  async function runImport() {
    if (parsedRows.length === 0 || importing) return;
    setImporting(true);
    setReport(null);
    try {
      const res = await fetch("/api/v1/links/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows: parsedRows }),
      });
      const json = (await res.json()) as ImportResponse & {
        error?: { message?: string };
      };
      if (!res.ok) {
        throw new Error(json.error?.message ?? "Import failed.");
      }
      setReport(json);
      void queryClient.invalidateQueries({ queryKey: ["dashboard-links"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-tags"] });
      toast.success(
        `Import finished: ${json.summary.created} created, ${json.summary.skipped} skipped, ${json.summary.errors} errors.`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Import failed.");
    } finally {
      setImporting(false);
    }
  }

  const previewRows = parsedRows.slice(0, 20);
  const errorOrSkippedCount = report
    ? report.summary.errors + report.summary.skipped
    : 0;

  return (
    <div className="mx-auto max-w-[1200px] space-y-6 text-sm">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
            Bulk Import &amp; Export
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Upload up to {BULK_IMPORT_CONFIG.maxRows.toLocaleString()} links at
            once via CSV, or stream-export your entire library.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            className="h-10 min-h-[44px] gap-1.5 sm:min-h-0"
            onClick={() =>
              triggerDownload(
                "sjr-import-template.csv",
                buildImportTemplateCsv(),
                "text/csv;charset=utf-8",
              )
            }
          >
            <FileSpreadsheet className="h-4 w-4 text-primary" aria-hidden="true" />
            Download template
          </Button>
          <Button
            type="button"
            variant="outline"
            className="h-10 min-h-[44px] gap-1.5 sm:min-h-0"
            onClick={() => {
              void fetch("/api/v1/links/export?format=csv")
                .then((r) => r.text())
                .then((text) =>
                  triggerDownload(
                    "sjr-links.csv",
                    text,
                    "text/csv;charset=utf-8",
                  ),
                );
            }}
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            Export CSV
          </Button>
          <Button
            type="button"
            variant="outline"
            className="h-10 min-h-[44px] gap-1.5 sm:min-h-0"
            onClick={() => {
              void fetch("/api/v1/links/export?format=json")
                .then((r) => r.text())
                .then((text) =>
                  triggerDownload(
                    "sjr-links.json",
                    text,
                    "application/json;charset=utf-8",
                  ),
                );
            }}
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            Export JSON
          </Button>
        </div>
      </div>

      {/* Dropzone */}
      <section className="rounded-[12px] border border-border bg-card p-6">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            const file = e.dataTransfer.files?.[0];
            if (file) handleFile(file);
          }}
          className={`flex flex-col items-center justify-center rounded-[10px] border-2 border-dashed px-6 py-10 text-center transition-colors ${
            dragActive
              ? "border-primary bg-primary/5"
              : "border-border bg-background/50"
          }`}
        >
          <FileUp
            className="h-9 w-9 text-primary/80"
            aria-hidden="true"
          />
          <p className="mt-3 text-sm font-semibold text-foreground">
            Drag and drop a CSV file here
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Columns:{" "}
            <code className="rounded bg-muted px-1 py-0.5 font-mono">
              url,alias,title,tags,expires_at
            </code>{" "}
            · Max {BULK_IMPORT_CONFIG.maxRows.toLocaleString()} rows
          </p>
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            aria-label="Choose CSV file to import"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleFile(f);
            }}
          />
          <Button
            type="button"
            variant="outline"
            className="mt-4 h-10 min-h-[44px] sm:min-h-0"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload className="mr-1.5 h-4 w-4" aria-hidden="true" />
            Choose CSV file
          </Button>
          {fileName && (
            <p className="mt-2 font-mono text-xs text-muted-foreground">
              Selected: {fileName}
            </p>
          )}
        </div>

        {parseError && (
          <div
            role="alert"
            className="mt-4 flex items-center gap-2 rounded-[8px] border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs font-medium text-destructive"
          >
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            {parseError}
          </div>
        )}
      </section>

      {/* Preview Table (first 20 rows) */}
      {parsedRows.length > 0 && (
        <section className="rounded-[12px] border border-border bg-card">
          <div className="flex flex-col gap-3 border-b border-border p-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-semibold text-foreground">
                Preview (showing {previewRows.length} of{" "}
                {parsedRows.length.toLocaleString()} rows)
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Processed in chunks of {BULK_IMPORT_CONFIG.chunkSize}. Identical
                rows are skipped idempotently.
              </p>
            </div>
            <Button
              type="button"
              disabled={importing}
              onClick={() => void runImport()}
              className="h-10 min-h-[44px] gap-2 bg-primary text-primary-foreground hover:bg-primary-hover sm:min-h-0"
            >
              {importing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Importing {parsedRows.length.toLocaleString()} links…
                </>
              ) : (
                <>
                  <Upload className="h-4 w-4" aria-hidden="true" />
                  Import {parsedRows.length.toLocaleString()} link
                  {parsedRows.length === 1 ? "" : "s"}
                </>
              )}
            </Button>
          </div>

          <div className="overflow-x-auto p-5">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border text-muted-foreground">
                  <th className="pb-2 pr-3 font-medium">Row</th>
                  <th className="pb-2 pr-3 font-medium">Destination URL</th>
                  <th className="pb-2 pr-3 font-medium">Alias</th>
                  <th className="pb-2 pr-3 font-medium">Title</th>
                  <th className="pb-2 pr-3 font-medium">Tags</th>
                  <th className="pb-2 font-medium">Expires at</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {previewRows.map((r) => (
                  <tr key={r.rowNumber}>
                    <td className="py-2 pr-3 font-mono text-muted-foreground">
                      {r.rowNumber}
                    </td>
                    <td className="max-w-[280px] truncate py-2 pr-3 font-mono text-foreground">
                      {r.url || <span className="text-destructive">(empty)</span>}
                    </td>
                    <td className="py-2 pr-3 font-mono text-muted-foreground">
                      {r.alias || "Auto"}
                    </td>
                    <td className="max-w-[180px] truncate py-2 pr-3 text-foreground">
                      {r.title || "—"}
                    </td>
                    <td className="py-2 pr-3">
                      {r.tags?.length ? r.tags.join(", ") : "—"}
                    </td>
                    <td className="py-2 font-mono text-muted-foreground">
                      {r.expires_at || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Import Report */}
      {report && (
        <section
          aria-labelledby="import-report-heading"
          className="rounded-[12px] border border-border bg-card p-5 space-y-4"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <h2
              id="import-report-heading"
              className="text-base font-semibold text-foreground"
            >
              Import Results
            </h2>
            <div className="flex flex-wrap gap-2">
              {errorOrSkippedCount > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    triggerDownload(
                      "sjr-import-errors.csv",
                      buildErrorReportCsv(report.results),
                      "text/csv;charset=utf-8",
                    )
                  }
                >
                  <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  Download error CSV ({errorOrSkippedCount})
                </Button>
              )}
              <Link
                href="/dashboard"
                className="inline-flex h-8 items-center rounded-[8px] bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
              >
                View links
              </Link>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-[8px] border border-emerald-500/30 bg-emerald-500/5 p-3.5">
              <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                Created
              </div>
              <p className="mt-1 font-mono text-2xl font-bold text-foreground">
                {report.summary.created.toLocaleString()}
              </p>
            </div>
            <div className="rounded-[8px] border border-amber-500/30 bg-amber-500/5 p-3.5">
              <div className="flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
                <SkipForward className="h-4 w-4" aria-hidden="true" />
                Skipped
              </div>
              <p className="mt-1 font-mono text-2xl font-bold text-foreground">
                {report.summary.skipped.toLocaleString()}
              </p>
            </div>
            <div className="rounded-[8px] border border-destructive/30 bg-destructive/5 p-3.5">
              <div className="flex items-center gap-1.5 text-xs font-medium text-destructive">
                <AlertCircle className="h-4 w-4" aria-hidden="true" />
                Errors
              </div>
              <p className="mt-1 font-mono text-2xl font-bold text-foreground">
                {report.summary.errors.toLocaleString()}
              </p>
            </div>
          </div>

          <div className="max-h-80 overflow-auto rounded-[8px] border border-border">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 bg-muted/90 text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Row</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Short URL</th>
                  <th className="px-3 py-2 font-medium">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border bg-card">
                {report.results.slice(0, 100).map((r) => (
                  <tr key={`${r.rowNumber}-${r.url}`}>
                    <td className="px-3 py-2 font-mono text-muted-foreground">
                      {r.rowNumber}
                    </td>
                    <td className="px-3 py-2">
                      {r.status === "created" ? (
                        <Badge
                          variant="outline"
                          className="border-emerald-500/30 bg-emerald-500/10 text-[11px] text-emerald-700 dark:text-emerald-400"
                        >
                          Created
                        </Badge>
                      ) : r.status === "skipped" ? (
                        <Badge variant="secondary" className="text-[11px]">
                          Skipped
                        </Badge>
                      ) : (
                        <Badge variant="destructive" className="text-[11px]">
                          Error
                        </Badge>
                      )}
                    </td>
                    <td className="px-3 py-2 font-mono text-foreground">
                      {r.shortUrl ?? "—"}
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {r.reason ?? r.url}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

