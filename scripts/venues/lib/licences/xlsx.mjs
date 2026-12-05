// Minimal reader for the first sheet of an .xlsx workbook, so licence lists need no new dependency.
// Uses the system unzip (already needed for the California export). Returns rows as objects keyed by the header row.

import { execFileSync } from "node:child_process";

const unescape = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

function part(file, name) {
  try { return execFileSync("unzip", ["-p", file, name], { maxBuffer: 1 << 30 }).toString("utf8"); } catch { return ""; }
}

function colIndex(ref) {
  const letters = ref.replace(/\d+/g, "");
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Parse sheet XML plus shared strings into an array of arrays. Exported for tests. */
export function parseSheet(sheetXml, sharedXml = "") {
  const shared = [...sharedXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => unescape([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("")));
  const rows = [];
  for (const r of sheetXml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = [];
    for (const c of r[1].matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1], body = c[2] ?? "";
      const ref = (attrs.match(/r="([A-Z]+\d+)"/) || [])[1];
      const type = (attrs.match(/t="(\w+)"/) || [])[1];
      let v = (body.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      if (type === "s") v = shared[Number(v)];
      else if (type === "inlineStr") v = [...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => unescape(t[1])).join("");
      else if (v != null) v = unescape(v);
      row[ref ? colIndex(ref) : row.length] = v ?? "";
    }
    rows.push(Array.from(row, (x) => x ?? ""));
  }
  return rows;
}

/** Read the first worksheet of an .xlsx file into objects keyed by its header row. */
export function readXlsx(file, headerCell) {
  return rowsToObjects(parseSheet(part(file, "xl/worksheets/sheet1.xml"), part(file, "xl/sharedStrings.xml")), headerCell);
}

/** Rows to objects. headerCell (a regex) finds the header row when title lines sit above it (New Jersey report). */
export function rowsToObjects(rows, headerCell) {
  const at = headerCell ? rows.findIndex((r) => r.some((c) => headerCell.test(String(c).trim()))) : 0;
  if (at < 0) return [];
  const header = rows[at] ?? [];
  return rows.slice(at + 1).map((r) => Object.fromEntries(header.map((h, i) => [String(h).trim(), r[i] ?? ""])));
}

/** Parse an HTML table saved with an .xls name (Oklahoma ABLE lists). The first row with several cells is the header. */
export function readHtmlTable(html) {
  const rows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((m) =>
    [...m[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((c) => unescape(c[1].replace(/<[^>]+>/g, "")).trim()));
  const h = rows.findIndex((r) => r.length > 3);
  if (h < 0) return [];
  const header = rows[h];
  return rows.slice(h + 1).filter((r) => r.length === header.length).map((r) => Object.fromEntries(header.map((k, i) => [k, r[i]])));
}
