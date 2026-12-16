"use client";

import { useMemo, useState, type ReactNode } from "react";
import { ukDay, type Platform, type Post } from "@/lib/social-schedule/shared";

/** One calendar item: the posts of the same title at the same time (a TikTok and its Reel share a card). */
type Item = {
  key: string;
  at: string;
  title: string;
  campaign: string | null;
  posts: Post[];
};
type Tone = "ready" | "kimber" | "siona" | "done" | "bad";

const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const isVideo = (u: string) => /\.(mp4|mov|m4v|webm)(\?|$)/i.test(u);

/** Campaign colours, keyed by the campaign name without its number. */
const COLOURS: Record<string, string> = {
  "shadow cards": "#dfb725",
  scan: "#6fa8a0",
  wall: "#b86744",
  "night shift": "#7d8fb3",
  flights: "#8a7fc4",
  families: "#8fbf7a",
  "20 years": "#c9a27a",
  "many names": "#d77fa1",
  aitc: "#5d9bd5",
};
function colour(campaign: string | null): string {
  const k = (campaign ?? "").replace(/^\d+\s*/, "").toLowerCase();
  if (k.includes("pin")) return "#e60023";
  return COLOURS[k] ?? "#84866d";
}

/** Day arithmetic on "YYYY-MM-DD" strings (UK calendar days). */
const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const weekday = (day: string) =>
  (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7;
const dayNum = (day: string) => Number(day.slice(8));
const dayLabel = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
const ukClock = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/London",
  });
const etClock = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/New_York",
  });

function toneOf(it: Item): Tone {
  const ps = it.posts;
  if (ps.some((p) => p.status === "failed")) return "bad";
  if (
    ps.every((p) => p.status === "published" || p.status === "scheduled_in_app")
  )
    return "done";
  if (ps.some((p) => !p.siona_ok_at)) return "siona";
  if (ps.some((p) => !p.confirmed_at)) return "kimber";
  return "ready";
}
const TONE_LABEL: Record<Tone, string> = {
  ready: "Ready",
  kimber: "Waiting Kimber",
  siona: "Waiting Siona",
  done: "Posted",
  bad: "Failed",
};

/* Small channel logos, drawn inline so they need no files. */
const TT_PATH =
  "M13.6 5h2.3c.2 1.6 1.3 2.8 2.9 3v2.3c-1.1 0-2.1-.3-2.9-.9v5.2a4.4 4.4 0 1 1-4.4-4.4c.2 0 .5 0 .7.1v2.4a2 2 0 1 0 1.4 1.9z";
function Logo({ platform }: { platform: Platform }) {
  if (platform === "tiktok")
    return (
      <svg viewBox="0 0 24 24" aria-label="TikTok">
        <rect width="24" height="24" rx="5" fill="#000" />
        <path d={TT_PATH} fill="#25f4ee" transform="translate(-.7 -.5)" />
        <path d={TT_PATH} fill="#fe2c55" transform="translate(.7 .5)" />
        <path d={TT_PATH} fill="#fff" />
      </svg>
    );
  if (platform === "instagram")
    return (
      <svg viewBox="0 0 24 24" aria-label="Instagram">
        <defs>
          <linearGradient id="schcal-ig" x1="0" y1="1" x2="1" y2="0">
            <stop offset="0" stopColor="#feda75" />
            <stop offset=".35" stopColor="#fa7e1e" />
            <stop offset=".6" stopColor="#d62976" />
            <stop offset="1" stopColor="#4f5bd5" />
          </linearGradient>
        </defs>
        <rect width="24" height="24" rx="6" fill="url(#schcal-ig)" />
        <rect
          x="5.5"
          y="5.5"
          width="13"
          height="13"
          rx="4"
          fill="none"
          stroke="#fff"
          strokeWidth="1.8"
        />
        <circle
          cx="12"
          cy="12"
          r="3.1"
          fill="none"
          stroke="#fff"
          strokeWidth="1.8"
        />
        <circle cx="16.1" cy="7.9" r="1" fill="#fff" />
      </svg>
    );
  return (
    <svg viewBox="0 0 24 24" aria-label="Pinterest">
      <rect width="24" height="24" rx="12" fill="#e60023" />
      <path
        d="M12.3 4.5c-4.1 0-6.2 2.9-6.2 5.4 0 1.5.6 2.8 1.8 3.3.2.1.4 0 .4-.2l.2-.7c.1-.2 0-.3-.1-.5-.3-.4-.6-1-.6-1.8 0-2.3 1.7-4.3 4.5-4.3 2.4 0 3.8 1.5 3.8 3.5 0 2.6-1.2 4.8-2.9 4.8-.9 0-1.6-.8-1.4-1.7.3-1.1.8-2.4.8-3.2 0-.7-.4-1.4-1.2-1.4-1 0-1.7 1-1.7 2.3 0 .8.3 1.4.3 1.4l-1.1 4.7c-.3 1.4 0 3.1 0 3.3 0 .1.1.1.2 0s1-1.3 1.4-2.6l.5-2.1c.3.5 1.1 1 2 1 2.6 0 4.4-2.4 4.4-5.6 0-2.4-2.1-4.7-5.3-4.7z"
        fill="#fff"
      />
    </svg>
  );
}

function Thumb({ it, size }: { it: Item; size: "card" | "mini" | "big" }) {
  const withMedia = it.posts.find((p) => p.cover_url || p.media.length);
  const src = withMedia ? withMedia.cover_url || withMedia.media[0] : null;
  const platforms = [...new Set(it.posts.map((p) => p.platform))];
  const carousel = it.posts.some((p) => p.format === "carousel");
  const tone = toneOf(it);
  return (
    <span
      className={`schc-thumb schc-${size}${src ? "" : " schc-empty"}`}
      style={{ ["--cc" as string]: colour(it.campaign) }}
    >
      {src ? (
        isVideo(src) ? (
          <video src={`${src}#t=1`} preload="metadata" muted playsInline />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt="" loading="lazy" />
        )
      ) : (
        <span className="schc-none">No file yet</span>
      )}
      <span className="schc-logos">
        {platforms.map((pl) => (
          <Logo key={pl} platform={pl} />
        ))}
      </span>
      {carousel && withMedia ? (
        <span className="schc-count">1/{withMedia.media.length}</span>
      ) : null}
      {size === "mini" ? <span className={`schc-dot schc-t-${tone}`} /> : null}
    </span>
  );
}

function Card({ it, onOpen }: { it: Item; onOpen: (it: Item) => void }) {
  const tone = toneOf(it);
  return (
    <button
      type="button"
      className="schc-card"
      style={{ ["--cc" as string]: colour(it.campaign) }}
      onClick={() => onOpen(it)}
    >
      <Thumb it={it} size="card" />
      <span className="schc-tx">
        <span className="schc-time">
          {ukClock(it.at)} UK ({etClock(it.at)} ET)
        </span>
        <span className="schc-title">{it.title}</span>
        <span className={`schc-pill schc-t-${tone}`}>{TONE_LABEL[tone]}</span>
      </span>
    </button>
  );
}

function Counts({ items }: { items: Item[] }) {
  const n = { ready: 0, kimber: 0, siona: 0, done: 0, bad: 0 } as Record<
    Tone,
    number
  >;
  items.forEach((it) => n[toneOf(it)]++);
  return (
    <span className="schc-counts">
      <span className="schc-pill">
        {items.length} post{items.length === 1 ? "" : "s"}
      </span>
      {(["ready", "kimber", "siona", "done", "bad"] as Tone[]).map((t) =>
        n[t] ? (
          <span key={t} className={`schc-pill schc-t-${t} schc-c-${t}`}>
            {n[t]} {TONE_LABEL[t].toLowerCase()}
          </span>
        ) : null,
      )}
    </span>
  );
}

function Section({
  title,
  range,
  items,
  open,
  children,
}: {
  title: string;
  range: string;
  items: Item[];
  open: boolean;
  children: ReactNode;
}) {
  return (
    <details className="schc-sec" open={open}>
      <summary>
        <span className="schc-h">
          {title} <span className="adm-sub">{range}</span>
        </span>
        <Counts items={items} />
      </summary>
      <div className="schc-body">{children}</div>
    </details>
  );
}

export default function ScheduleCalendar({
  posts,
  renderPost,
}: {
  posts: Post[];
  renderPost: (p: Post) => ReactNode;
}) {
  const [open, setOpen] = useState<Item | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const today = ukDay(new Date().toISOString());
  const monday = addDays(today, -weekday(today));

  const byDay = useMemo(() => {
    const groups = new Map<string, Item>();
    for (const p of posts) {
      if (p.status === "cancelled") continue;
      const key = `${p.scheduled_at}|${p.title}`;
      const g = groups.get(key) ?? {
        key,
        at: p.scheduled_at,
        title: p.title,
        campaign: p.campaign,
        posts: [],
      };
      g.posts.push(p);
      groups.set(key, g);
    }
    const m = new Map<string, Item[]>();
    for (const it of [...groups.values()].sort((a, b) =>
      a.at.localeCompare(b.at),
    )) {
      const d = ukDay(it.at);
      m.set(d, [...(m.get(d) ?? []), it]);
    }
    return m;
  }, [posts]);

  const on = (day: string) => byDay.get(day) ?? [];
  const span = (from: string, n: number) =>
    Array.from({ length: n }, (_, i) => addDays(from, i));
  const items = (days: string[]) => days.flatMap(on);

  const week = (days: string[]) => (
    <div className="schc-week">
      {days.map((d) => (
        <div
          key={d}
          className={`schc-day${d === today ? " schc-today" : ""}${d < today ? " schc-past" : ""}`}
        >
          <div className="schc-dh">
            <span>{DOW[weekday(d)]}</span>
            <b>{dayNum(d)}</b>
          </div>
          <div className="schc-list">
            {on(d).length ? (
              on(d).map((it) => <Card key={it.key} it={it} onOpen={setOpen} />)
            ) : (
              <span className="schc-nothing">Nothing</span>
            )}
          </div>
        </div>
      ))}
    </div>
  );

  const thisWeek = span(monday, 7);
  const nextWeek = span(addDays(monday, 7), 7);
  const month = span(addDays(monday, 14), 28);
  const pickedInMonth = picked && month.includes(picked) ? picked : null;

  return (
    <div className="schc">
      <div className="schc-legend">
        <span className="schc-key">
          <Logo platform="tiktok" /> TikTok <Logo platform="instagram" />{" "}
          Instagram <Logo platform="pinterest" /> Pinterest
        </span>
        {(["ready", "kimber", "siona"] as Tone[]).map((t) => (
          <span key={t}>
            <i className={`schc-dot schc-t-${t}`} /> {TONE_LABEL[t]}
          </span>
        ))}
      </div>

      <Section
        title="This week"
        range={`${dayLabel(thisWeek[0])} to ${dayLabel(thisWeek[6])}`}
        items={items(thisWeek)}
        open
      >
        {week(thisWeek)}
      </Section>
      <Section
        title="Next week"
        range={`${dayLabel(nextWeek[0])} to ${dayLabel(nextWeek[6])}`}
        items={items(nextWeek)}
        open
      >
        {week(nextWeek)}
      </Section>
      <Section
        title="Month ahead"
        range={`${dayLabel(month[0])} to ${dayLabel(month[27])}`}
        items={items(month)}
        open
      >
        <div className="schc-mhead">
          {DOW.map((d) => (
            <div key={d}>{d}</div>
          ))}
        </div>
        <div className="schc-month">
          {month.map((d) => (
            <div
              key={d}
              role="button"
              tabIndex={0}
              className={`schc-mc${d === today ? " schc-today" : ""}${d === pickedInMonth ? " schc-sel" : ""}`}
              onClick={() => setPicked(d)}
              onKeyDown={(e) => (e.key === "Enter" ? setPicked(d) : null)}
            >
              <span className="schc-n">
                {dayNum(d) === 1 || d === month[0]
                  ? dayLabel(d).replace(/^\w+ /, "")
                  : dayNum(d)}
              </span>
              <span className="schc-minis">
                {on(d).map((it) => (
                  <button
                    key={it.key}
                    type="button"
                    title={`${ukClock(it.at)} ${it.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpen(it);
                    }}
                  >
                    <Thumb it={it} size="mini" />
                  </button>
                ))}
              </span>
            </div>
          ))}
        </div>
        <div className="schc-picked">
          {pickedInMonth ? (
            <>
              <h4>{dayLabel(pickedInMonth)}</h4>
              {on(pickedInMonth).length ? (
                on(pickedInMonth).map((it) => (
                  <Card key={it.key} it={it} onOpen={setOpen} />
                ))
              ) : (
                <span className="schc-nothing">Nothing that day</span>
              )}
            </>
          ) : (
            <span className="schc-nothing">Tap a day to list its posts</span>
          )}
        </div>
      </Section>

      {open ? (
        <div className="schc-backdrop" onClick={() => setOpen(null)}>
          <div
            className="schc-drawer"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label={open.title}
          >
            <button
              type="button"
              className="schc-x"
              onClick={() => setOpen(null)}
              aria-label="Close"
            >
              ×
            </button>
            <p className="adm-sub">{open.campaign}</p>
            <h3>{open.title}</h3>
            {open.posts.map((p) => {
              const live = posts.find((q) => q.id === p.id) ?? p;
              return <div key={p.id}>{renderPost(live)}</div>;
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
