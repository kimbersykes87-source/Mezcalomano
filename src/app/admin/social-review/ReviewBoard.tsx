"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useRouter } from "next/navigation";
import {
  allDecided,
  buildBrief,
  counts,
  overall,
  reviewerName,
  sortComments,
  tc,
  tcSeconds,
  type Comment,
  type Decision,
  type Reviewer,
  type Round,
  type RoundState,
  type Video,
} from "@/lib/social-review/shared";

const STATUS: Record<ReturnType<typeof overall>, string> = { approved: "Approved", feedback: "Changes", waiting: "Not reviewed" };
const markText = (d: Decision | null) => (d === "approved" ? "approved" : d === "feedback" ? "changes" : "not yet");

function setReviewerCookie(who: Reviewer) {
  document.cookie = `mm_reviewer=${who}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=strict; secure`;
}

// Phone preview. Safe zones are % of the 9:16 video frame (TikTok: RightBlogger overlay figures; Reels: Meta guidance).
// navPct is the app's opaque bottom bar as a % of the iPhone screen height.
const PHONE_UI = {
  tiktok: { src: "/assets/social-review/tiktok-ui.png", navPct: 11.8, safe: { top: 10.3, bottom: 27.5, left: 0, right: 17.1 } },
  reels: { src: "/assets/social-review/reels-ui.svg", navPct: 8.9, safe: { top: 14, bottom: 35, left: 6, right: 6 } },
} as const;

// Review files are 1080p at about 12 Mbps, far more than a 280 px preview needs. When Cloudflare Media
// Transformations is enabled on the zone, play a cached 720p copy; if it is not (404), the video falls back to the original.
const MEDIA_HOST = "https://media.mezcalomano.com/";
const fastSrc = (u: string) => (u.startsWith(MEDIA_HOST) ? `${MEDIA_HOST}cdn-cgi/media/mode=video,width=720,height=1280,fit=scale-down/${u}` : u);

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export default function ReviewBoard({
  rounds,
  initial,
  initialWho,
  emailTo,
}: {
  rounds: Round[];
  initial: RoundState;
  initialWho: Reviewer | null;
  emailTo: string;
}) {
  const router = useRouter();
  const [state, setState] = useState<RoundState>(initial);
  const [who, setWho] = useState<Reviewer | null>(initialWho);
  const [sel, setSel] = useState(0);
  const [clean, setClean] = useState(false);
  const [showUi, setShowUi] = useState(true);
  const [showSafe, setShowSafe] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [slowFailed, setSlowFailed] = useState<Set<string>>(() => new Set());
  const [draftTc, setDraftTc] = useState("Whole video");
  const [draftText, setDraftText] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  // Keyboard: space play/pause, left/right 1 s, comma/period one frame. Ignored while typing or on a focused control.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || el?.closest("input, textarea, select, button, a, [contenteditable]")) return;
      const v = videoRef.current;
      if (!v) return;
      const step = { ArrowLeft: -1, ArrowRight: 1, ",": -1 / 30, ".": 1 / 30 }[e.key];
      if (e.key === " ") {
        e.preventDefault();
        if (v.paused) void v.play();
        else v.pause();
      } else if (step != null) {
        e.preventDefault();
        v.pause();
        v.currentTime = Math.max(0, Math.min(v.duration || 0, v.currentTime + step));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const videos = state.videos;
  const cur: Video | undefined = videos[sel];
  const c = counts(videos);
  const brief = useMemo(() => buildBrief(state), [state]);

  const pickWho = (w: Reviewer) => {
    setReviewerCookie(w);
    setWho(w);
  };

  async function act(body: Record<string, unknown>): Promise<boolean> {
    if (!who) {
      setMsg({ ok: false, text: "Pick Kimber or Siona first" });
      return false;
    }
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/social-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, who }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setMsg({ ok: false, text: json?.error ?? `Could not save (HTTP ${res.status})` });
        return false;
      }
      if (json.state) setState(json.state as RoundState);
      if (json.sentTo) setMsg({ ok: true, text: `Feedback emailed to ${json.sentTo}` });
      return true;
    } catch {
      setMsg({ ok: false, text: "Network error, nothing saved" });
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (!cur) return <p className="adm-empty">This round has no videos.</p>;

  const mine = who ? (who === "kimber" ? cur.decision_kimber : cur.decision_siona) : null;
  const theirs = who === "kimber" ? cur.decision_siona : cur.decision_kimber;
  const other: Reviewer = who === "kimber" ? "siona" : "kimber";
  const dur = Number(cur.duration_s);
  const comments = sortComments(cur.comments);

  const tcOptions = ["Whole video"];
  for (let s = 0; s <= Math.ceil(dur); s++) tcOptions.push(tc(s));
  for (let i = 1; i <= cur.beats.length; i++) tcOptions.push(`Beat ${i}`);
  tcOptions.push("Caption", "Hashtags", "Voiceover");
  if (!tcOptions.includes(draftTc)) tcOptions.push(draftTc);

  const resetForm = (keepTc = false) => {
    setDraftText("");
    setEditing(null);
    if (!keepTc) setDraftTc("Whole video");
  };

  const selectVideo = (i: number) => {
    setSel(i);
    resetForm();
    setMsg(null);
  };

  const commentHere = () => {
    const v = videoRef.current;
    if (v) v.pause();
    setEditing(null);
    setDraftTc(tc(v?.currentTime ?? 0));
    document.getElementById("sr-note")?.focus();
  };

  const ui = clean ? PHONE_UI.reels : PHONE_UI.tiktok;
  const origSrc = clean && cur.clean_url ? cur.clean_url : cur.video_url;

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) void v.play();
    else v.pause();
  };

  const seek = (t: string) => {
    const s = tcSeconds(t);
    const v = videoRef.current;
    if (s == null || !v) return;
    v.currentTime = s;
    v.pause();
  };

  const save = async (another: boolean) => {
    const text = draftText.trim();
    if (!text) {
      setMsg({ ok: false, text: "Write a comment first" });
      return;
    }
    const ok = editing
      ? await act({ action: "edit", commentId: editing, timecode: draftTc, body: text })
      : await act({ action: "comment", videoId: cur.id, timecode: draftTc, body: text });
    if (ok) {
      resetForm(another);
      if (another) document.getElementById("sr-note")?.focus();
    }
  };

  const startEdit = (x: Comment) => {
    setEditing(x.id);
    setDraftTc(x.timecode);
    setDraftText(x.body);
    document.getElementById("sr-note")?.focus();
  };

  const setDecision = (d: Decision) => act({ action: "decide", videoId: cur.id, decision: mine === d ? null : d });

  const copyBrief = async () => {
    try {
      await navigator.clipboard.writeText(brief);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setMsg({ ok: false, text: "Copy failed: select the text below and copy it" });
    }
  };

  const ready = allDecided(videos);
  const sendFirst = () => {
    if (window.confirm(`Have you both finished? This emails the feedback below to ${emailTo}.`)) act({ action: "send", roundId: state.round.id });
  };
  const sendAgain = () => {
    if (window.confirm(`Email the feedback as it stands now to ${state.round.email_to ?? emailTo}?`)) act({ action: "resend", roundId: state.round.id });
  };

  return (
    <div className="sr">
      <section className="adm-section sr-bar">
        <div className="sr-who" role="group" aria-label="Who is reviewing">
          <span className="adm-sub">Reviewing as</span>
          {(["kimber", "siona"] as Reviewer[]).map((w) => (
            <button key={w} type="button" className={`adm-btn${who === w ? " adm-btn-primary" : ""}`} aria-pressed={who === w} onClick={() => pickWho(w)}>
              {reviewerName(w)}
            </button>
          ))}
          {!who && <span className="sr-warn">Pick your name to comment and decide</span>}
        </div>
        <label className="sr-field">
          <span className="adm-sub">Round</span>
          <select value={state.round.slug} onChange={(e) => router.push(`/admin/social-review?round=${encodeURIComponent(e.target.value)}`)}>
            {rounds.map((r) => (
              <option key={r.id} value={r.slug}>
                {r.title} ({r.version})
              </option>
            ))}
          </select>
        </label>
        <div className="sr-progress">
          <div>
            <strong>
              {c.decided} of {c.total}
            </strong>{" "}
            decided: {c.approved} approved, {c.feedback} with changes, {c.waiting} waiting
          </div>
          <div className="sr-meter">
            <i style={{ width: `${c.total ? Math.round((100 * c.decided) / c.total) : 0}%` }} />
          </div>
          <div className="adm-sub">
            {state.round.email_sent_at
              ? `Feedback emailed ${when(state.round.email_sent_at)}${state.round.email_to ? ` to ${state.round.email_to}` : ""}`
              : ready
                ? "Every video is decided. When you have both finished commenting, press Send feedback"
                : "Send feedback unlocks when every video is decided"}
          </div>
        </div>
        <div className="sr-actions">
          <button type="button" className="adm-btn" onClick={copyBrief}>
            {copied ? "Copied" : "Copy as Claude brief"}
          </button>
          {state.round.email_sent_at ? (
            <button type="button" className="adm-btn" onClick={sendAgain} disabled={busy || !who}>
              Send again
            </button>
          ) : (
            <button type="button" className="adm-btn adm-btn-primary" onClick={sendFirst} disabled={busy || !who || !ready}>
              Send feedback
            </button>
          )}
        </div>
      </section>

      {msg && <div className={msg.ok ? "sr-msg sr-msg-ok" : "sr-msg sr-msg-bad"} role="status">{msg.text}</div>}

      <div className="sr-main">
        <section className="adm-section sr-list" aria-label="Videos in this round">
          <h2>{videos.length} videos</h2>
          {videos.map((v, i) => {
            const o = overall(v);
            const open = v.comments.filter((x) => !x.done).length;
            return (
              <button key={v.id} type="button" className={`sr-row${i === sel ? " sr-row-on" : ""}`} aria-current={i === sel} onClick={() => selectVideo(i)}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {v.poster_url ? <img src={v.poster_url} alt="" /> : <span className="sr-noimg" />}
                <span className="sr-row-text">
                  <strong>
                    {v.code} {v.title}
                  </strong>
                  <span className="adm-sub">
                    {Number(v.duration_s).toFixed(1)} s, {open} open {open === 1 ? "note" : "notes"}
                  </span>
                  <span className="sr-row-status">
                    <span className={`sr-pill sr-pill-${o}`}>{STATUS[o]}</span>
                    <span className="adm-sub">
                      K {markText(v.decision_kimber)}, S {markText(v.decision_siona)}
                    </span>
                  </span>
                </span>
              </button>
            );
          })}
        </section>

        <section className="adm-section sr-player" aria-label="Player">
          <div className="sr-tabs" role="group" aria-label="Version">
            <button type="button" className={`adm-btn${!clean ? " adm-btn-primary" : ""}`} aria-pressed={!clean} onClick={() => setClean(false)}>
              TikTok (voiceover)
            </button>
            <button
              type="button"
              className={`adm-btn${clean ? " adm-btn-primary" : ""}`}
              aria-pressed={clean}
              disabled={!cur.clean_url}
              onClick={() => setClean(true)}
            >
              Instagram (clean)
            </button>
          </div>
          <div className="sr-device">
            <div
              className="sr-screen"
              role="button"
              tabIndex={0}
              aria-label={playing ? "Pause video" : "Play video"}
              onClick={togglePlay}
              onKeyDown={(e) => {
                if (e.key === " " || e.key === "Enter") {
                  e.preventDefault();
                  togglePlay();
                }
              }}
            >
              <div className="sr-area" style={{ bottom: `${ui.navPct}%` }}>
                <div className="sr-frame9">
                  <video
                    ref={videoRef}
                    key={`${cur.id}-${clean}`}
                    src={slowFailed.has(origSrc) ? origSrc : fastSrc(origSrc)}
                    poster={cur.poster_url ?? undefined}
                    playsInline
                    loop
                    preload="auto"
                    onPlay={() => setPlaying(true)}
                    onPause={() => setPlaying(false)}
                    onWaiting={() => setBuffering(true)}
                    onPlaying={() => setBuffering(false)}
                    onCanPlay={() => setBuffering(false)}
                    onLoadedMetadata={() => setPlaying(false)}
                    onError={() => {
                      if (!slowFailed.has(origSrc)) setSlowFailed((prev) => new Set(prev).add(origSrc));
                    }}
                  />
                </div>
              </div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {showUi && <img className="sr-ui" src={ui.src} alt="" />}
              {showSafe && (
                <div className="sr-area sr-safe-layer" style={{ bottom: `${ui.navPct}%` }}>
                  <div className="sr-frame9">
                    <div
                      className="sr-safe"
                      style={{ top: `${ui.safe.top}%`, bottom: `${ui.safe.bottom}%`, left: `${ui.safe.left}%`, right: `${ui.safe.right}%` }}
                    >
                      <span>Safe zone</span>
                    </div>
                  </div>
                </div>
              )}
              {!playing && !buffering && <span className="sr-playhint" aria-hidden="true" />}
              {buffering && <span className="sr-spinner" role="status" aria-label="Loading video" />}
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="sr-device-frame" src="/assets/social-review/iphone-frame.png" alt="" />
          </div>
          <Scrubber videoRef={videoRef} videoKey={`${cur.id}-${clean}`} dur={dur} playing={playing} onToggle={togglePlay} />
          <div className="sr-tabs" role="group" aria-label="Overlays">
            <button type="button" className={`adm-btn${showUi ? " adm-btn-primary" : ""}`} aria-pressed={showUi} onClick={() => setShowUi(!showUi)}>
              App buttons
            </button>
            <button type="button" className={`adm-btn${showSafe ? " adm-btn-primary" : ""}`} aria-pressed={showSafe} onClick={() => setShowSafe(!showSafe)}>
              Safe zone
            </button>
          </div>
          <div className="sr-track" aria-label="Comments on the timeline">
            {cur.comments
              .filter((x) => !x.done && tcSeconds(x.timecode) != null)
              .map((x) => (
                <button
                  key={x.id}
                  type="button"
                  className="sr-dot"
                  style={{ left: `${Math.min(100, (100 * (tcSeconds(x.timecode) ?? 0)) / dur)}%` }}
                  title={`${x.timecode} ${x.body}`}
                  aria-label={`Jump to ${x.timecode}: ${x.body}`}
                  onClick={() => seek(x.timecode)}
                />
              ))}
          </div>
          <div className="sr-actions">
            <button type="button" className="adm-btn sr-wide" onClick={commentHere}>
              + Comment at the paused time
            </button>
            <button type="button" className="adm-btn" onClick={() => videoRef.current?.requestFullscreen?.()}>
              Full screen
            </button>
            <a className="adm-btn" href={origSrc} target="_blank" rel="noopener noreferrer" title="Opens the full 1080p file in a new tab">
              Full quality
            </a>
          </div>
          <p className="adm-sub sr-keys">Keys: space play or pause, ← → one second, , . one frame</p>
          {cur.beats.length > 0 && (
            <div>
              <div className="adm-sub">Beats (pick one to comment on it)</div>
              <div className="sr-beats">
                {cur.beats.map((b, i) => (
                  <button
                    key={b.still_url}
                    type="button"
                    className={draftTc === `Beat ${i + 1}` ? "sr-beat sr-beat-on" : "sr-beat"}
                    aria-label={`Comment on beat ${i + 1}`}
                    onClick={() => {
                      setDraftTc(`Beat ${i + 1}`);
                      document.getElementById("sr-note")?.focus();
                    }}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={b.still_url} alt="" />
                    <span>B{i + 1}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        <section className="sr-side" aria-label="Review">
          <div className="adm-section">
            <h2>
              {cur.code} {cur.title}
            </h2>
            <p className="adm-sub sr-file">{clean && cur.clean_file_name ? cur.clean_file_name : cur.file_name}</p>
            <div className="sr-decide">
              <button type="button" className={`sr-approve${mine === "approved" ? " on" : ""}`} aria-pressed={mine === "approved"} disabled={busy || !who} onClick={() => setDecision("approved")}>
                Approve
              </button>
              <button type="button" className={`sr-changes${mine === "feedback" ? " on" : ""}`} aria-pressed={mine === "feedback"} disabled={busy || !who} onClick={() => setDecision("feedback")}>
                Needs changes
              </button>
              {who && (
                <span className="adm-sub">
                  {reviewerName(other)}: {markText(theirs)}
                </span>
              )}
            </div>
            <p className="adm-sub">Either approval is enough unless the other marks Needs changes. Press your choice again to clear it.</p>
          </div>

          <div className="adm-section">
            <h2>Comments</h2>
            {comments.length === 0 && <p className="adm-empty">No comments yet</p>}
            <ul className="sr-comments">
              {comments.map((x) => (
                <li key={x.id} className={x.done ? "done" : undefined}>
                  <button type="button" className="sr-tc" onClick={() => seek(x.timecode)} disabled={tcSeconds(x.timecode) == null}>
                    {x.timecode}
                  </button>
                  <span className="sr-body">
                    <span className="sr-text">{x.body}</span>
                    <span className="adm-sub">
                      {reviewerName(x.author)}, {when(x.updated_at)}
                    </span>
                  </span>
                  <span className="sr-cbtns">
                    <button type="button" className="adm-btn" disabled={busy || !who} aria-pressed={x.done} onClick={() => act({ action: "done", commentId: x.id, done: !x.done })}>
                      {x.done ? "Reopen" : "Done"}
                    </button>
                    <button type="button" className="adm-btn" disabled={busy || !who} onClick={() => startEdit(x)}>
                      Edit
                    </button>
                    {who === x.author && (
                      <button
                        type="button"
                        className="adm-btn"
                        disabled={busy}
                        onClick={() => window.confirm("Delete this comment?") && act({ action: "delete", commentId: x.id })}
                      >
                        Delete
                      </button>
                    )}
                  </span>
                </li>
              ))}
            </ul>

            <form
              className="sr-form"
              onSubmit={(e) => {
                e.preventDefault();
                save(false);
              }}
            >
              <div className="sr-form-row">
                <label className="sr-field sr-tcfield">
                  <span className="adm-sub">Timecode</span>
                  <select value={draftTc} onChange={(e) => setDraftTc(e.target.value)}>
                    {tcOptions.map((o) => (
                      <option key={o} value={o}>
                        {/^Beat /.test(o) ? `${o} (still)` : o === "Voiceover" ? "Voiceover script" : o}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="sr-field sr-grow">
                  <span className="adm-sub">{editing ? "Edit comment" : "Add comment"}</span>
                  <textarea
                    id="sr-note"
                    rows={2}
                    maxLength={2000}
                    value={draftText}
                    placeholder="center the pour"
                    onChange={(e) => setDraftText(e.target.value)}
                  />
                </label>
              </div>
              <div className="sr-actions">
                <button type="submit" className="adm-btn adm-btn-primary" disabled={busy || !who}>
                  {editing ? "Save changes" : "Save comment"}
                </button>
                {!editing && (
                  <button type="button" className="adm-btn" disabled={busy || !who} onClick={() => save(true)}>
                    Save and add another
                  </button>
                )}
                {editing && (
                  <button type="button" className="adm-btn" onClick={() => resetForm()}>
                    Cancel
                  </button>
                )}
              </div>
            </form>
          </div>

          {(cur.caption || cur.hashtags) && (
            <div className="adm-section">
              <h2>Caption and hashtags</h2>
              {cur.caption && <p className="sr-caption">{cur.caption}</p>}
              {cur.hashtags && <p className="sr-tags">{cur.hashtags}</p>}
              <p className="adm-sub">To comment on these, set the timecode to Caption or Hashtags.</p>
            </div>
          )}
        </section>
      </div>

      <section className="adm-section">
        <h2>Feedback as it will be emailed</h2>
        <p className="adm-sub">Paste it into Claude Code in D:\Claude\Mezcalomano to make the changes.</p>
        <pre className="sr-brief">{brief}</pre>
      </section>
    </div>
  );
}

// Own component so the 4 times a second timeupdate only re-renders the scrub bar, not the whole board.
function Scrubber({
  videoRef,
  videoKey,
  dur,
  playing,
  onToggle,
}: {
  videoRef: RefObject<HTMLVideoElement | null>;
  videoKey: string;
  dur: number;
  playing: boolean;
  onToggle: () => void;
}) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    setNow(v.currentTime);
    const tick = () => setNow(v.currentTime);
    v.addEventListener("timeupdate", tick);
    v.addEventListener("seeked", tick);
    return () => {
      v.removeEventListener("timeupdate", tick);
      v.removeEventListener("seeked", tick);
    };
  }, [videoRef, videoKey]);
  return (
    <div className="sr-controls">
      <button type="button" className="adm-btn" onClick={onToggle} aria-label={playing ? "Pause" : "Play"}>
        {playing ? "Pause" : "Play"}
      </button>
      <input
        type="range"
        min={0}
        max={dur || 0}
        step={0.01}
        value={Math.min(now, dur || 0)}
        aria-label="Position"
        onChange={(e) => {
          const t = Number(e.target.value);
          const v = videoRef.current;
          if (v) v.currentTime = t;
          setNow(t);
        }}
      />
      <span className="adm-sub">
        {clock(now)} / {clock(dur)}
      </span>
    </div>
  );
}
