"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const isVideo = (u: string) => /\.(mp4|mov|m4v|webm)(\?|$)/i.test(u);

type Props = { items: string[]; start: number; title?: string; onClose: () => void };

/** Full-screen viewer for a post's images and videos (approve at real size). */
export default function MediaLightbox({ items, start, title, onClose }: Props) {
  const [i, setI] = useState(start);
  const touchX = useRef<number | null>(null);
  const n = items.length;
  const go = (d: number) => setI((v) => (v + d + n) % n);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") setI((v) => (v + 1) % n);
      else if (e.key === "ArrowLeft") setI((v) => (v - 1 + n) % n);
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [n, onClose]);

  const u = items[i];

  return createPortal(
    <div
      className="sch-lb"
      role="dialog"
      aria-modal="true"
      aria-label="Full-screen preview"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onTouchStart={(e) => {
        touchX.current = e.touches[0].clientX;
      }}
      onTouchEnd={(e) => {
        if (touchX.current === null || n < 2) return;
        const dx = e.changedTouches[0].clientX - touchX.current;
        touchX.current = null;
        if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1);
      }}
    >
      <div className="sch-lb-bar">
        <span className="sch-lb-title">
          {title}
          {n > 1 ? ` · ${i + 1}/${n}` : ""}
        </span>
        <a className="sch-lb-btn" href={u} target="_blank" rel="noreferrer">
          Open file
        </a>
        <button className="sch-lb-btn" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>
      <div className="sch-lb-stage" onClick={(e) => e.target === e.currentTarget && onClose()}>
        {isVideo(u) ? (
          <video key={u} src={u} controls autoPlay playsInline />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={u} src={u} alt="" />
        )}
      </div>
      {n > 1 ? (
        <>
          <button className="sch-lb-nav sch-lb-prev" onClick={() => go(-1)} aria-label="Previous">
            ‹
          </button>
          <button className="sch-lb-nav sch-lb-next" onClick={() => go(1)} aria-label="Next">
            ›
          </button>
        </>
      ) : null}
    </div>,
    document.body
  );
}
