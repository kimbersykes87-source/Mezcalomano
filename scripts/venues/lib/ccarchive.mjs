// Read one archived page from Common Crawl (data.commoncrawl.org) by WARC file, offset and length.
// Used only for leads whose live site cannot be read; the result is dated to the crawl, not today.
import zlib from "node:zlib";
import { USER_AGENT } from "./robots.mjs";

export async function fetchWarcRecord(filename, offset, length) {
  const start = Number(offset), end = start + Number(length) - 1;
  const res = await fetch(`https://data.commoncrawl.org/${filename}`, { headers: { Range: `bytes=${start}-${end}`, "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(60000) });
  if (res.status !== 206 && res.status !== 200) return { ok: false, reason: `http_${res.status}` };
  const raw = zlib.gunzipSync(Buffer.from(await res.arrayBuffer()));
  return { ok: true, ...splitWarc(raw) };
}

/** WARC record -> { date, contentType, body } (body as Buffer, HTTP headers removed). */
export function splitWarc(raw) {
  const s = raw.toString("latin1");
  const date = s.match(/WARC-Date:\s*(\S+)/i)?.[1] ?? null;
  const httpStart = s.indexOf("HTTP/");
  const headEnd = s.indexOf("\r\n\r\n", httpStart);
  const head = s.slice(httpStart, headEnd);
  const contentType = head.match(/content-type:\s*([^\r\n;]+)/i)?.[1]?.trim() ?? "";
  return { date, contentType, body: raw.subarray(headEnd + 4) };
}
