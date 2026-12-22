#!/usr/bin/env node
/**
 * Moves the media of scheduled posts from Supabase Storage to Cloudflare R2 (media.mezcalomano.com) and makes the
 * small stills that /schedule shows. Supabase stays the inbox: new files are still uploaded there and attached to
 * rows as before; run this afterwards to move them on.
 *
 * For every file used by a social_posts row (media or cover_url) that is still on Supabase:
 *   1. find a local copy with the same size and MD5 (--local), else download it once;
 *   2. upload it, and "<name>_thumb.jpg" beside it, to R2;
 *   3. check the public address serves the right number of bytes;
 *   4. point the row at the new address. Approvals, times and words are not touched.
 * Rows that are posting now, or due within the next hour, are left for the next run.
 * The old addresses are saved to a JSON file first. Nothing is deleted from Supabase unless --clean --yes is given.
 *
 * Needs: ffmpeg on PATH, wrangler logged in to the Cloudflare account that owns the bucket, and
 * NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local (or --env <file>).
 *
 * Run from the repo root:
 *   node scripts/social-schedule/media-to-r2.mjs --dry-run
 *   node scripts/social-schedule/media-to-r2.mjs --local "D:\Claude\Mezcalomano" --local "<another folder>"
 *   node scripts/social-schedule/media-to-r2.mjs --clean          lists Supabase files no row uses (older than 2 days)
 *   node scripts/social-schedule/media-to-r2.mjs --clean --yes    deletes them
 */

import { createClient } from "@supabase/supabase-js";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const MEDIA = "https://media.mezcalomano.com";
const R2_BUCKET = "mezcalomano-giveaway"; // the bucket behind media.mezcalomano.com
const SB_BUCKET = "social-media";
const SOON_MS = 60 * 60_000;
const KEEP_MS = 2 * 86400_000;
const TYPES = { mp4: "video/mp4", mov: "video/quicktime", m4v: "video/x-m4v", webm: "video/webm", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };

const flag = (name) => process.argv.includes(`--${name}`);
const args = (name) => process.argv.flatMap((a, i) => (a === `--${name}` && process.argv[i + 1] ? [process.argv[i + 1]] : []));
const dryRun = flag("dry-run");

function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf-8").split(/\r?\n/)) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m && !process.env[m[1].trim()]) process.env[m[1].trim()] = m[2].trim().replace(/^["']|["']$/g, "");
  }
}
loadEnv(args("env")[0] ?? path.join(root, ".env.local"));

const url = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "").replace(/\/$/, "");
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) {
  console.error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are needed (.env.local or --env)");
  process.exit(1);
}
const db = createClient(url, serviceKey, { auth: { persistSession: false } });
const PREFIX = `${url}/storage/v1/object/public/${SB_BUCKET}/`;

const mb = (n) => `${(n / 1e6).toFixed(1)} MB`;
const ext = (name) => name.split(".").pop().toLowerCase();
const thumbName = (name) => name.replace(/\.[a-z0-9]+$/i, "_thumb.jpg");
const nameOf = (u) => (u?.startsWith(PREFIX) ? decodeURIComponent(u.slice(PREFIX.length).split("?")[0]) : null);
/** The first folder on Supabase is an upload code, so it is replaced with a hash of itself. */
const keyOf = (name) => {
  const [code, ...rest] = name.split("/");
  return ["social", createHash("sha256").update(code).digest("hex").slice(0, 16), ...rest].join("/");
};
const publicUrl = (key) => `${MEDIA}/${key.split("/").map(encodeURIComponent).join("/")}`;

/** Every file in the Supabase bucket: name -> { size, md5, created }. */
async function listBucket(folder = "", out = new Map()) {
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await db.storage.from(SB_BUCKET).list(folder, { limit: 1000, offset });
    if (error) throw new Error(error.message);
    for (const o of data) {
      const name = folder ? `${folder}/${o.name}` : o.name;
      if (!o.id) await listBucket(name, out);
      else out.set(name, { size: Number(o.metadata?.size), md5: String(o.metadata?.eTag ?? "").replace(/"/g, ""), created: Date.parse(o.created_at) });
    }
    if (data.length < 1000) return out;
  }
}

async function allPosts() {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("social_posts").select("id,title,platform,status,scheduled_at,updated_at,media,cover_url").order("id").range(from, from + 999);
    if (error) throw new Error(error.message);
    rows.push(...data);
    if (data.length < 1000) return rows;
  }
}

/** Local files whose size matches one we need: size -> paths. */
function indexLocal(dirs, sizes) {
  const out = new Map();
  const walk = (dir) => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name !== "node_modules" && e.name !== ".git") walk(p);
      } else if (e.isFile() && TYPES[ext(e.name)]) {
        let size;
        try {
          size = fs.statSync(p).size;
        } catch {
          continue;
        }
        if (sizes.has(size)) out.set(size, [...(out.get(size) ?? []), p]);
      }
    }
  };
  dirs.forEach(walk);
  return out;
}
const md5 = (file) => createHash("md5").update(fs.readFileSync(file)).digest("hex");

function put(key, file, contentType) {
  // On Windows the call goes through cmd (shell: true), which splits unquoted text at spaces.
  const win = process.platform === "win32";
  const q = (s) => (win ? `"${s}"` : s);
  const r = spawnSync(
    "wrangler",
    ["r2", "object", "put", q(`${R2_BUCKET}/${key}`), "--file", q(file), "--content-type", contentType, "--cache-control", q("public, max-age=31536000, immutable"), "--remote"],
    { stdio: ["ignore", "ignore", "inherit"], shell: win }
  );
  if (r.status !== 0) throw new Error(`upload failed: ${key}`);
}

/** Is the file public, and (if a size is given) complete? The query keeps a "not found" out of Cloudflare's cache. */
async function served(key, size) {
  const res = await fetch(`${publicUrl(key)}?check=${Date.now()}`, { method: "HEAD", cache: "no-store" });
  return res.ok && (size === undefined || Number(res.headers.get("content-length")) === size);
}

async function makeThumb(file, isVideo, out) {
  if (!isVideo) {
    await sharp(file).resize({ width: 270, withoutEnlargement: true }).jpeg({ quality: 78 }).toFile(out);
    return;
  }
  const r = spawnSync("ffmpeg", ["-v", "error", "-y", "-ss", "1", "-i", file, "-frames:v", "1", "-vf", "scale=270:-2", "-q:v", "4", out], { stdio: ["ignore", "ignore", "inherit"] });
  if (r.status !== 0 || !fs.existsSync(out)) throw new Error(`no still from ${file}`);
}

async function move() {
  const posts = await allPosts();
  const bucket = await listBucket();
  const now = Date.now();
  const names = new Set();
  const todo = [];
  let later = 0;
  for (const p of posts) {
    const mine = [...(p.media ?? []), p.cover_url].map(nameOf).filter(Boolean);
    if (!mine.length) continue;
    const due = Date.parse(p.scheduled_at) - now;
    const busy = p.status === "preparing" || p.status === "publishing" || (p.status === "waiting" && due < SOON_MS && due > -6 * SOON_MS);
    if (busy) {
      later++;
      continue;
    }
    todo.push(p);
    mine.forEach((n) => names.add(n));
  }
  const total = [...names].reduce((n, x) => n + (bucket.get(x)?.size ?? 0), 0);
  console.log(`${todo.length} rows use ${names.size} files on Supabase (${mb(total)}). ${later} rows left for the next run.`);
  if (!names.size) return;

  const local = indexLocal(args("local"), new Set([...names].map((n) => bucket.get(n)?.size)));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mm-r2-"));
  const moved = new Map();
  let downloaded = 0;
  let failed = 0;
  let i = 0;
  for (const name of names) {
    i++;
    const info = bucket.get(name);
    try {
      if (!info) throw new Error("not in the Supabase bucket");
      const key = keyOf(name);
      const same = (local.get(info.size) ?? []).find((f) => md5(f) === info.md5);
      if (dryRun) {
        if (!same) downloaded += info.size;
        continue;
      }
      if (!(await served(key, info.size)) || !(await served(thumbName(key)))) {
        let file = same;
        if (!file) {
          const { data, error } = await db.storage.from(SB_BUCKET).download(name);
          if (error) throw new Error(error.message);
          file = path.join(tmp, `f${i}.${ext(name)}`);
          fs.writeFileSync(file, Buffer.from(await data.arrayBuffer()));
          if (fs.statSync(file).size !== info.size) throw new Error("the download is incomplete");
          downloaded += info.size;
        }
        const still = path.join(tmp, `t${i}.jpg`);
        const type = TYPES[ext(name)];
        if (!type) throw new Error("unknown file type");
        await makeThumb(file, type.startsWith("video/"), still);
        put(thumbName(key), still, "image/jpeg");
        put(key, file, type);
        if (!(await served(key, info.size))) throw new Error("the public address does not serve it yet");
        fs.rmSync(still, { force: true });
        if (!same) fs.rmSync(file, { force: true });
      }
      moved.set(PREFIX + name, publicUrl(key));
      console.log(`${i}/${names.size} ${name.split("/").slice(1).join("/")}${same ? "" : " (downloaded)"}`);
    } catch (err) {
      failed++;
      console.error(`${i}/${names.size} FAILED ${name}: ${err.message}`);
    }
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  if (dryRun) {
    console.log(`Dry run: ${mb(downloaded)} would be downloaded, the rest has a local copy.`);
    return;
  }

  const backup = path.join(os.homedir(), `mm-social-media-urls-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(backup, JSON.stringify(todo.map(({ id, media, cover_url }) => ({ id, media, cover_url })), null, 1));
  console.log(`Old addresses saved to ${backup}`);

  const swap = (u) => {
    const name = nameOf(u);
    return name ? (moved.get(PREFIX + name) ?? u) : u;
  };
  let updated = 0;
  let skipped = 0;
  for (const p of todo) {
    const media = (p.media ?? []).map(swap);
    const cover_url = swap(p.cover_url);
    if ([...media, cover_url].some(nameOf)) {
      skipped++;
      continue;
    }
    // Only if nothing else changed the row (or started posting it) since it was read.
    const { data, error } = await db
      .from("social_posts")
      .update({ media, cover_url, updated_at: new Date().toISOString() })
      .eq("id", p.id)
      .eq("updated_at", p.updated_at)
      .eq("status", p.status)
      .select("id");
    if (error) throw new Error(error.message);
    if (!data.length) {
      skipped++;
      continue;
    }
    await db.from("social_post_log").insert({ post_id: p.id, who: "media-to-r2", action: "media_moved", detail: "Supabase to media.mezcalomano.com" });
    updated++;
  }
  console.log(`Done: ${updated} rows now use ${MEDIA}. ${skipped} rows unchanged, ${failed} files failed, ${mb(downloaded)} downloaded. Run again for the rest.`);
  if (failed) process.exitCode = 1;
}

async function clean() {
  const used = new Set((await allPosts()).flatMap((p) => [...(p.media ?? []), p.cover_url]).map(nameOf).filter(Boolean));
  const old = [...(await listBucket())].filter(([name, o]) => !used.has(name) && Date.now() - o.created > KEEP_MS);
  const size = old.reduce((n, [, o]) => n + o.size, 0);
  old.forEach(([name, o]) => console.log(`${mb(o.size)}  ${name}`));
  console.log(`${old.length} Supabase files are used by no row (${mb(size)}).`);
  if (!flag("yes")) return console.log("Nothing deleted. Add --yes to delete them.");
  for (let i = 0; i < old.length; i += 100) {
    const { error } = await db.storage.from(SB_BUCKET).remove(old.slice(i, i + 100).map(([name]) => name));
    if (error) throw new Error(error.message);
  }
  console.log(`Deleted ${old.length} files.`);
}

(flag("clean") ? clean() : move()).catch((err) => {
  console.error(String(err?.message ?? err));
  process.exit(1);
});
