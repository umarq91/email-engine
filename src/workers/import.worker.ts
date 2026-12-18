/// <reference lib="webworker" />
/**
 * Parses CSV/TSV/XLSX files off the main thread so large imports never freeze the UI.
 * Keeps raw rows in worker memory; the page asks for normalised leads once a mapping is chosen.
 */
import Papa from "papaparse";
import * as XLSX from "xlsx";
import { detectMapping, IMPORT_LIMITS, normalizeRows, type ColumnMapping, type NormalizedLead } from "@/lib/leads";

export type WorkerRequest = { type: "parse"; file: File } | { type: "normalize"; mapping: ColumnMapping };

export type WorkerResponse =
  | { type: "progress"; loaded: number; total: number }
  | { type: "parsed"; headers: string[]; rowCount: number; sample: Record<string, string>[]; mapping: ColumnMapping }
  | { type: "normalized"; leads: NormalizedLead[] }
  | { type: "error"; message: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;
let headers: string[] = [];
let rows: Record<string, string>[] = [];

const post = (m: WorkerResponse) => ctx.postMessage(m);
const clip = (v: unknown) => String(v ?? "").slice(0, IMPORT_LIMITS.maxCellLength);

function uniqueHeaders(raw: unknown[]): string[] {
  const seen = new Map<string, number>();
  return raw.map((h, i) => {
    const base = String(h ?? "").trim() || `Column ${i + 1}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base} (${n})`;
  });
}

function parseCsv(file: File): Promise<void> {
  return new Promise((resolve, reject) => {
    let rawHeaders: string[] | null = null;
    let tooMany = false;
    Papa.parse<string[]>(file, {
      header: false,
      skipEmptyLines: "greedy",
      chunkSize: 1024 * 1024,
      chunk: (results, parser) => {
        for (const r of results.data) {
          if (!rawHeaders) {
            rawHeaders = uniqueHeaders(r);
            if (rawHeaders.length > IMPORT_LIMITS.maxColumns) {
              parser.abort();
              reject(new Error(`This file has ${rawHeaders.length} columns; the limit is ${IMPORT_LIMITS.maxColumns}.`));
              return;
            }
            continue;
          }
          if (rows.length >= IMPORT_LIMITS.maxRows) {
            tooMany = true;
            parser.abort();
            return;
          }
          const obj: Record<string, string> = {};
          rawHeaders.forEach((h, i) => (obj[h] = clip(r[i])));
          rows.push(obj);
        }
        post({ type: "progress", loaded: results.meta.cursor, total: file.size });
      },
      complete: () => {
        if (tooMany) return reject(new Error(`This file has more than ${IMPORT_LIMITS.maxRows.toLocaleString()} rows. Split it into smaller files.`));
        headers = rawHeaders ?? [];
        resolve();
      },
      error: (err) => reject(err),
    });
  });
}

async function parseSpreadsheet(file: File): Promise<void> {
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array", dense: true, cellDates: true });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  if (!sheet) throw new Error("The workbook has no sheets.");
  const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, defval: "", blankrows: false });
  const headerIdx = grid.findIndex((r) => r.some((c) => String(c ?? "").trim()));
  if (headerIdx === -1) throw new Error("The first sheet is empty.");
  headers = uniqueHeaders(grid[headerIdx]);
  if (headers.length > IMPORT_LIMITS.maxColumns) throw new Error(`Too many columns (limit ${IMPORT_LIMITS.maxColumns}).`);
  const body = grid.slice(headerIdx + 1);
  if (body.length > IMPORT_LIMITS.maxRows) throw new Error(`More than ${IMPORT_LIMITS.maxRows.toLocaleString()} rows. Split the file.`);
  rows = body.map((r) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => (obj[h] = clip(r[i])));
    return obj;
  });
}

ctx.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  try {
    if (msg.type === "parse") {
      headers = [];
      rows = [];
      if (msg.file.size > IMPORT_LIMITS.maxFileBytes) throw new Error("Files larger than 50 MB are not supported.");
      const ext = msg.file.name.split(".").pop()?.toLowerCase();
      if (ext === "xlsx" || ext === "xls") await parseSpreadsheet(msg.file);
      else await parseCsv(msg.file);
      if (!rows.length) throw new Error("No data rows found. The first row must contain column names.");
      post({ type: "parsed", headers, rowCount: rows.length, sample: rows.slice(0, 50), mapping: detectMapping(headers, rows.slice(0, 200)) });
    } else if (msg.type === "normalize") {
      post({ type: "normalized", leads: normalizeRows(rows, msg.mapping) });
    }
  } catch (err) {
    post({ type: "error", message: err instanceof Error ? err.message : "Could not read this file." });
  }
};
