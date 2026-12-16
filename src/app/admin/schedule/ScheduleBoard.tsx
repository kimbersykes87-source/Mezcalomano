"use client";

import { useMemo, useState } from "react";
import ScheduleCalendar from "./ScheduleCalendar";
import {
  isReviewer,
  reviewerName,
  REVIEWERS,
  type Reviewer,
} from "@/lib/social-review/shared";
import {
  editable,
  etTime,
  FORMAT_NAME,
  isoToUkInput,
  PLATFORM_NAME,
  stage,
  ukDay,
  ukInputToIso,
  ukTime,
  type Platform,
  type Post,
} from "@/lib/social-schedule/shared";

type Filter = "all" | "mine" | "failed" | Platform;

function setReviewerCookie(who: Reviewer) {
  document.cookie = `mm_reviewer=${who}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=strict; secure`;
}

const isVideo = (u: string) => /\.(mp4|mov|m4v|webm)(\?|$)/i.test(u);

const dayHeading = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });

const needsMe = (p: Post, who: Reviewer | null) =>
  editable(p) &&
  p.status !== "failed" &&
  (who === "siona"
    ? !p.siona_ok_at
    : who === "kimber"
      ? Boolean(p.siona_ok_at) && !p.confirmed_at && p.media.length > 0
      : false);

export default function ScheduleBoard({
  initial,
  initialWho,
}: {
  initial: Post[];
  initialWho: Reviewer | null;
}) {
  const [posts, setPosts] = useState<Post[]>(initial);
  const [who, setWho] = useState<Reviewer | null>(initialWho);
  const [filter, setFilter] = useState<Filter>("mine");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [armed, setArmed] = useState(false);
  const [view, setView] = useState<"calendar" | "list">("calendar");

  async function send(
    action: string,
    ids: string[],
    patch?: Record<string, unknown>,
  ) {
    if (!who) return setMsg("Pick who you are first.");
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ who, action, ids, patch }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        error?: string;
        posts?: Post[];
        changed?: number;
        skipped?: string[];
      };
      if (!json.ok) throw new Error(json.error || "Could not save.");
      if (json.posts) setPosts(json.posts);
      if (json.skipped?.length)
        setMsg(`Done ${json.changed}. Not changed: ${json.skipped.join("; ")}`);
      else if (ids.length > 1) setMsg(`Done: ${json.changed} posts.`);
      return true;
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Could not save.");
      return false;
    } finally {
      setBusy(false);
      setArmed(false);
    }
  }

  const counts = useMemo(() => {
    const live = posts.filter((p) => editable(p) && p.status !== "failed");
    return {
      siona: live.filter((p) => !p.siona_ok_at).length,
      kimber: live.filter((p) => p.siona_ok_at && !p.confirmed_at).length,
      ready: live.filter((p) => p.siona_ok_at && p.confirmed_at).length,
      done: posts.filter(
        (p) => p.status === "published" || p.status === "scheduled_in_app",
      ).length,
      failed: posts.filter((p) => p.status === "failed").length,
    };
  }, [posts]);

  const shown = posts.filter((p) =>
    filter === "all"
      ? true
      : filter === "mine"
        ? needsMe(p, who)
        : filter === "failed"
          ? p.status === "failed"
          : p.platform === filter,
  );
  const days = useMemo(() => {
    const m = new Map<string, Post[]>();
    for (const p of shown) {
      const d = ukDay(p.scheduled_at);
      m.set(d, [...(m.get(d) ?? []), p]);
    }
    return [...m.entries()];
  }, [shown]);

  const bulk = shown.filter((p) => needsMe(p, who));
  const bulkAction = who === "siona" ? "siona_ok" : "confirm";
  const bulkLabel =
    who === "siona"
      ? `OK the words on all ${bulk.length} shown`
      : `Confirm all ${bulk.length} shown`;

  return (
    <div className="sr sch">
      <div className="sch-bar">
        <span className="adm-sub">I am</span>
        {REVIEWERS.map((r) => (
          <button
            key={r}
            className={`adm-btn${who === r ? " adm-btn-primary" : ""}`}
            onClick={() => {
              setWho(r);
              setReviewerCookie(r);
            }}
          >
            {reviewerName(r)}
          </button>
        ))}
        <span className="sch-gap" />
        <span className="sch-views">
          {(["calendar", "list"] as const).map((v) => (
            <button
              key={v}
              className={`adm-btn${view === v ? " adm-btn-primary" : ""}`}
              onClick={() => setView(v)}
            >
              {v === "calendar" ? "Calendar" : "List"}
            </button>
          ))}
        </span>
        <span className="adm-sub">
          Needs Siona {counts.siona} · Needs Kimber {counts.kimber} · Confirmed{" "}
          {counts.ready} · Done {counts.done}
          {counts.failed ? (
            <strong className="sch-bad"> · Failed {counts.failed}</strong>
          ) : null}
        </span>
      </div>

      {msg && view === "calendar" ? <p className="adm-msg">{msg}</p> : null}
      {view === "calendar" ? (
        <ScheduleCalendar
          posts={posts}
          renderPost={(p) => (
            <PostCard
              p={p}
              who={who}
              busy={busy}
              editing={editing === p.id}
              onEdit={(on) => setEditing(on ? p.id : null)}
              send={send}
            />
          )}
        />
      ) : (
        <>
          <div className="sch-bar">
            {(
              [
                "mine",
                "all",
                "instagram",
                "tiktok",
                "pinterest",
                "failed",
              ] as Filter[]
            ).map((f) => (
              <button
                key={f}
                className={`adm-btn${filter === f ? " adm-btn-primary" : ""}`}
                onClick={() => setFilter(f)}
              >
                {f === "mine"
                  ? "Needs me"
                  : f === "all"
                    ? "Everything"
                    : f === "failed"
                      ? "Failed"
                      : PLATFORM_NAME[f]}
              </button>
            ))}
            <span className="sch-gap" />
            {who && bulk.length > 1 ? (
              armed ? (
                <>
                  <button
                    className="adm-btn adm-btn-primary"
                    disabled={busy}
                    onClick={() =>
                      send(
                        bulkAction,
                        bulk.map((p) => p.id),
                      )
                    }
                  >
                    Yes, {bulkLabel.toLowerCase()}
                  </button>
                  <button className="adm-btn" onClick={() => setArmed(false)}>
                    No
                  </button>
                </>
              ) : (
                <button
                  className="adm-btn"
                  disabled={busy}
                  onClick={() => setArmed(true)}
                >
                  {bulkLabel}
                </button>
              )
            ) : null}
          </div>

          {msg ? <p className="adm-msg">{msg}</p> : null}
          {!who ? (
            <p className="adm-empty">
              Pick who you are above. Siona OKs the words; Kimber confirms.
            </p>
          ) : null}
          {days.length === 0 ? (
            <p className="adm-empty">
              {filter === "mine"
                ? "Nothing needs you right now."
                : "No posts here."}
            </p>
          ) : null}

          {days.map(([day, list]) => (
            <section key={day} className="sch-day">
              <h2>{dayHeading(day)}</h2>
              {list.map((p) => (
                <PostCard
                  key={p.id}
                  p={p}
                  who={who}
                  busy={busy}
                  editing={editing === p.id}
                  onEdit={(on) => setEditing(on ? p.id : null)}
                  send={send}
                />
              ))}
            </section>
          ))}
        </>
      )}
    </div>
  );
}

function PostCard({
  p,
  who,
  busy,
  editing,
  onEdit,
  send,
}: {
  p: Post;
  who: Reviewer | null;
  busy: boolean;
  editing: boolean;
  onEdit: (on: boolean) => void;
  send: (
    action: string,
    ids: string[],
    patch?: Record<string, unknown>,
  ) => Promise<boolean | void>;
}) {
  const st = stage(p);
  const [draft, setDraft] = useState({
    title: p.title,
    caption: p.caption,
    link: p.link ?? "",
    board: p.board ?? "",
    when: isoToUkInput(p.scheduled_at),
  });
  const canEdit = editable(p);

  return (
    <article className={`sch-post sch-${st.tone}`}>
      <div className="sch-head">
        <div>
          <div className="sch-when">
            {ukTime(p.scheduled_at)} UK{" "}
            <span className="adm-sub">({etTime(p.scheduled_at)})</span>
          </div>
          <div className="sch-title">
            <span className={`sch-tag sch-${p.platform}`}>
              {PLATFORM_NAME[p.platform]}
            </span>{" "}
            {FORMAT_NAME[p.format]}
            {p.campaign ? (
              <span className="adm-sub"> · {p.campaign}</span>
            ) : null}{" "}
            · <strong>{p.title}</strong>
          </div>
        </div>
        <div className={`sch-stage sch-stage-${st.tone}`}>{st.label}</div>
      </div>

      <div className="sch-body">
        <div className="sch-media">
          {p.media.slice(0, 10).map((u, i) =>
            isVideo(u) ? (
              <video
                key={i}
                src={`${u}#t=0.5`}
                preload="metadata"
                muted
                controls
                playsInline
                poster={p.cover_url ?? undefined}
              />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={i} src={u} alt="" loading="lazy" />
            ),
          )}
          {!p.media.length ? (
            <p className="adm-sub">No file attached yet.</p>
          ) : null}
        </div>

        <div className="sch-copy">
          {editing ? (
            <div className="sch-form">
              <label>
                Title
                <input
                  value={draft.title}
                  onChange={(e) =>
                    setDraft({ ...draft, title: e.target.value })
                  }
                />
              </label>
              <label>
                Caption
                <textarea
                  rows={7}
                  value={draft.caption}
                  onChange={(e) =>
                    setDraft({ ...draft, caption: e.target.value })
                  }
                />
              </label>
              {p.platform === "pinterest" ? (
                <>
                  <label>
                    Link
                    <input
                      value={draft.link}
                      onChange={(e) =>
                        setDraft({ ...draft, link: e.target.value })
                      }
                    />
                  </label>
                  <label>
                    Board
                    <input
                      value={draft.board}
                      onChange={(e) =>
                        setDraft({ ...draft, board: e.target.value })
                      }
                    />
                  </label>
                </>
              ) : null}
              <label>
                Time (UK)
                <input
                  type="datetime-local"
                  value={draft.when}
                  onChange={(e) => setDraft({ ...draft, when: e.target.value })}
                />
              </label>
              <div className="sch-actions">
                <button
                  className="adm-btn adm-btn-primary"
                  disabled={busy}
                  onClick={async () => {
                    const patch: Record<string, unknown> = {
                      title: draft.title,
                      caption: draft.caption,
                      scheduled_at: ukInputToIso(draft.when),
                    };
                    if (p.platform === "pinterest")
                      Object.assign(patch, {
                        link: draft.link,
                        board: draft.board,
                      });
                    if (await send("edit", [p.id], patch)) onEdit(false);
                  }}
                >
                  Save
                </button>
                <button className="adm-btn" onClick={() => onEdit(false)}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <>
              <p className="sch-caption">
                {p.caption || <span className="adm-sub">No caption yet.</span>}
              </p>
              {p.link ? (
                <p className="adm-sub">
                  Link: <a href={p.link}>{p.link}</a>
                  {p.board ? ` · Board: ${p.board}` : ""}
                </p>
              ) : null}
              {p.notes ? <p className="adm-sub">Note: {p.notes}</p> : null}
              {p.error ? <p className="sch-bad">Error: {p.error}</p> : null}
              {p.permalink ? (
                <p>
                  <a href={p.permalink} target="_blank" rel="noreferrer">
                    Open the live post
                  </a>
                </p>
              ) : null}
            </>
          )}

          {!editing ? (
            <div className="sch-actions">
              {canEdit && p.status !== "failed" && isReviewer(who) ? (
                who === "siona" ? (
                  p.siona_ok_at ? (
                    <button
                      className="adm-btn"
                      disabled={busy}
                      onClick={() => send("siona_undo", [p.id])}
                    >
                      Take back my OK
                    </button>
                  ) : (
                    <button
                      className="adm-btn adm-btn-primary"
                      disabled={busy}
                      onClick={() => send("siona_ok", [p.id])}
                    >
                      Words OK
                    </button>
                  )
                ) : p.confirmed_at ? (
                  <button
                    className="adm-btn"
                    disabled={busy}
                    onClick={() => send("unconfirm", [p.id])}
                  >
                    Unconfirm
                  </button>
                ) : (
                  <button
                    className="adm-btn adm-btn-primary"
                    disabled={busy || !p.siona_ok_at || !p.media.length}
                    onClick={() => send("confirm", [p.id])}
                  >
                    {!p.media.length
                      ? "Confirm (no file yet)"
                      : p.siona_ok_at
                        ? "Confirm"
                        : "Confirm (needs Siona first)"}
                  </button>
                )
              ) : null}
              {canEdit ? (
                <button
                  className="adm-btn"
                  disabled={busy}
                  onClick={() => onEdit(true)}
                >
                  Edit
                </button>
              ) : null}
              {p.status === "failed" ? (
                <button
                  className="adm-btn adm-btn-primary"
                  disabled={busy}
                  onClick={() => send("retry", [p.id])}
                >
                  Try again
                </button>
              ) : null}
              {canEdit ? (
                <button
                  className="adm-btn"
                  disabled={busy}
                  onClick={() => send("cancel", [p.id])}
                >
                  Cancel post
                </button>
              ) : null}
              {p.status === "cancelled" ? (
                <button
                  className="adm-btn"
                  disabled={busy}
                  onClick={() => send("restore", [p.id])}
                >
                  Restore
                </button>
              ) : null}
              <span className="adm-sub sch-route">
                {p.route === "api"
                  ? "Posts automatically"
                  : "Claude schedules it in the app"}
              </span>
            </div>
          ) : null}
        </div>
      </div>
    </article>
  );
}
