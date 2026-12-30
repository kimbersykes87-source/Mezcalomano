#!/usr/bin/env node
/**
 * Adds a review round to admin.mezcalomano.com/social-review.
 *
 * Reads a finals folder (e.g. D:\Claude\Mezcalomano\exports\TikTok_2026-12-03), uploads each video of one version,
 * its _clean twin and its per-beat review stills to the Cloudflare R2 bucket behind media.mezcalomano.com, then writes
 * the round and its videos to Supabase (tables from migration 20261205112630_social_review.sql).
 *
 * Expects, for version v02:
 *   MZM_TT_01_jabali-wild-boar_v02.mp4         the video reviewed (voiceover version)
 *   MZM_TT_01_jabali-wild-boar_v02_clean.mp4   optional, the silent Instagram version
 *   review/v02/MZM_TT_01_v02_b1.png ...         optional, one still per beat (b1 is also the poster)
 *   captions.txt                                optional, "Caption:" and "Hashtags:" lines under each file name
 *
 * Needs: ffprobe on PATH, wrangler logged in to the Cloudflare account that owns the bucket (`wrangler login`),
 * NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local (or --env <file>).
 * Files go under review/<round slug>-<random>/ so the addresses cannot be guessed. Nothing is deleted from R2.
 *
 * Run from the repo root:
 *   node scripts/social-review/upload-round.mjs --folder "D:\Claude\Mezcalomano\exports\TikTok_2026-12-03" --version v02 \
 *     --title "TikTok 2026-12-03" --drive https://drive.google.com/drive/folders/... --dry-run
 * Drop --dry-run to upload. --replace swaps out a round with the same slug (its comments are deleted with it).
 *
 * --add puts the videos into an existing round instead of making a new one, so a series shares one entry in the
 * dropdown. Video titles then carry their version, a video with the same code is replaced (its comments go with it),
 * the others are kept, and the round's email is reset so the feedback goes again once everything is decided.
 * Agave in the City: every city goes into the one round, e.g.
 *   node scripts/social-review/upload-round.mjs --folder "D:\Claude\Mezcalomanoe\AgaveInTheCity\exports\AITC_review_<date>"  *     --version v01 --slug agave-in-the-city --add
 */

import { createClient } from "@supabase/supabase-js";
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const MEDIA = "https://media.mezcalomano.com";

function arg(name, fallback = null) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback;
}
const flag = (name) => process.argv.includes(`--${name}`);

function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf-8").split(/\r?\n/)) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m && !process.env[m[1].trim()]) process.env[m[1].trim()] = m[2].trim().replace(/^["']|["']$/g, "");
  }
}

const folder = arg("folder");
const version = arg("version");
const title = arg("title");
const bucket = arg("bucket", "mezcalomano-giveaway");
const drive = arg("drive");
const dryRun = flag("dry-run");
const replace = flag("replace");
const add = flag("add");
if (!folder || !version || !(title || (add && arg("slug")))) {
  console.error('Usage: --folder <dir> --version v02 --title "TikTok 2026-12-03" [--drive <url>] [--slug s] [--env file] [--dry-run] [--replace | --add]');
  process.exit(1);
}
if (!/^v\d{2}$/.test(version)) throw new Error("--version looks like v02");
const slug = arg("slug", `${title}-${version}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""));

loadEnv(arg("env", path.join(root, ".env.local")));
loadEnv(path.join(root, ".env"));

/** Caption and hashtags per video code: the last block in captions.txt whose file name has that code. */
function readCaptions() {
  const file = path.join(folder, "captions.txt");
  const out = {};
  if (!fs.existsSync(file)) return out;
  let code = null;
  for (const line of fs.readFileSync(file, "utf-8").split(/\r?\n/)) {
    const head = line.match(/^MZM_TT_(\d{2})_\S+\.mp4/);
    if (head) {
      code = head[1];
      continue;
    }
    const cap = line.match(/^Caption:\s*(.+)$/);
    const tags = line.match(/^Hashtags:\s*(.+)$/);
    if (code && cap) out[code] = { ...out[code], caption: cap[1].trim() };
    if (code && tags) out[code] = { ...out[code], hashtags: tags[1].trim() };
  }
  return out;
}

function duration(file) {
  const s = execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf-8" });
  const d = Number(s.trim());
  if (!Number.isFinite(d) || d <= 0) throw new Error(`No duration for ${file}`);
  return Math.round(d * 100) / 100;
}

const titleFrom = (s) => {
  const t = s.replace(/-/g, " ");
  return t.charAt(0).toUpperCase() + t.slice(1);
};

function put(key, file, contentType) {
  if (dryRun) {
    console.log(`  would upload ${path.basename(file)} -> ${MEDIA}/${key}`);
    return;
  }
  // On Windows the call goes through cmd (shell: true), which splits unquoted paths at spaces (e.g. "G:\Shared drives").
  const fileArg = process.platform === "win32" ? `"${file}"` : file;
  const r = spawnSync("wrangler", ["r2", "object", "put", `${bucket}/${key}`, "--file", fileArg, "--content-type", contentType, "--remote"], {
    stdio: ["ignore", "ignore", "inherit"],
    shell: process.platform === "win32",
  });
  if (r.status !== 0) throw new Error(`Upload failed for ${path.basename(file)}`);
  console.log(`  uploaded ${path.basename(file)}`);
}

async function main() {
  const names = fs.readdirSync(folder);
  const re = new RegExp(`^(MZM_TT_(\\d{2})_([a-z0-9-]+))_${version}\\.mp4$`);
  const found = names.map((n) => n.match(re)).filter(Boolean).sort((a, b) => a[2].localeCompare(b[2]));
  if (!found.length) throw new Error(`No MZM_TT_xx_<name>_${version}.mp4 files in ${folder}`);
  const captions = readCaptions();
  const prefix = `review/${slug}-${randomBytes(6).toString("hex")}`;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mm-review-"));
  console.log(`Round ${slug}: ${found.length} videos, uploading under ${MEDIA}/${prefix}/${dryRun ? " (dry run)" : ""}`);

  const videos = [];
  for (const [file, base, code, vslug] of found) {
    console.log(`${code} ${vslug}`);
    const cleanName = `${base}_${version}_clean.mp4`;
    const hasClean = names.includes(cleanName);
    put(`${prefix}/${file}`, path.join(folder, file), "video/mp4");
    if (hasClean) put(`${prefix}/${cleanName}`, path.join(folder, cleanName), "video/mp4");

    const beats = [];
    const stillDir = path.join(folder, "review", version);
    for (let b = 1; b <= 12; b++) {
      const png = path.join(stillDir, `MZM_TT_${code}_${version}_b${b}.png`);
      if (!fs.existsSync(png)) break;
      const jpg = path.join(tmp, `MZM_TT_${code}_${version}_b${b}.jpg`);
      await sharp(png).resize({ width: 540, withoutEnlargement: true }).jpeg({ quality: 80 }).toFile(jpg);
      put(`${prefix}/${path.basename(jpg)}`, jpg, "image/jpeg");
      beats.push({ label: `Beat ${b}`, still_url: `${MEDIA}/${prefix}/${path.basename(jpg)}` });
    }

    videos.push({
      position: Number(code),
      code,
      slug: vslug,
      title: add ? `${titleFrom(vslug)} ${version}` : titleFrom(vslug),
      file_name: file,
      clean_file_name: hasClean ? cleanName : null,
      duration_s: duration(path.join(folder, file)),
      video_url: `${MEDIA}/${prefix}/${file}`,
      clean_url: hasClean ? `${MEDIA}/${prefix}/${cleanName}` : null,
      poster_url: beats[0]?.still_url ?? null,
      beats,
      caption: captions[code]?.caption ?? null,
      hashtags: captions[code]?.hashtags ?? null,
    });
  }
  fs.rmSync(tmp, { recursive: true, force: true });

  if (dryRun) {
    console.log(JSON.stringify({ slug, title, version, folder, videos: videos.map((v) => ({ ...v, beats: v.beats.length })) }, null, 2));
    return;
  }

  const url = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are needed (.env.local or --env)");
  const db = createClient(url, key, { auth: { persistSession: false } });

  const { data: existing, error: e0 } = await db.from("social_review_rounds").select("id").eq("slug", slug).maybeSingle();
  if (e0) throw new Error(e0.message);
  if (add) {
    if (!existing) throw new Error(`Round ${slug} not found: --add puts videos into an existing round.`);
    const codes = videos.map((v) => v.code);
    const { error: d } = await db.from("social_review_videos").delete().eq("round_id", existing.id).in("code", codes);
    if (d) throw new Error(d.message);
    const { error: i } = await db.from("social_review_videos").insert(videos.map((v) => ({ ...v, round_id: existing.id })));
    if (i) throw new Error(i.message);
    const { error: u } = await db
      .from("social_review_rounds")
      .update({ email_sent_at: null, email_to: null, opened_at: new Date().toISOString() })
      .eq("id", existing.id);
    if (u) throw new Error(u.message);
    console.log(`Done: added ${codes.join(", ")} to https://admin.mezcalomano.com/social-review?round=${slug}`);
    return;
  }
  if (existing && !replace) throw new Error(`Round ${slug} already exists. Use --replace to swap it out (deletes its comments), or --add.`);
  if (existing) {
    const { error } = await db.from("social_review_rounds").delete().eq("id", existing.id);
    if (error) throw new Error(error.message);
  }
  const { data: round, error: e1 } = await db
    .from("social_review_rounds")
    .insert({ slug, title, version, folder, drive_url: drive })
    .select("id")
    .single();
  if (e1) throw new Error(e1.message);
  const { error: e2 } = await db.from("social_review_videos").insert(videos.map((v) => ({ ...v, round_id: round.id })));
  if (e2) throw new Error(e2.message);
  console.log(`Done: https://admin.mezcalomano.com/social-review?round=${slug}`);
}

main().catch((err) => {
  console.error(String(err?.message ?? err));
  process.exit(1);
});
