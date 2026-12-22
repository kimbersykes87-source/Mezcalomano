"use client";

import { useState } from "react";
import { isVideo, thumbUrl } from "@/lib/social-schedule/shared";

/**
 * A still for a media file. Never loads the video itself: the calendar shows dozens at once, and full videos as
 * thumbnails used up the storage plan's monthly download allowance (Dec 2026). No still yet: images load
 * themselves, videos show a play mark.
 */
export default function MediaStill({ src }: { src: string }) {
  const [missing, setMissing] = useState<string | null>(null);
  if (missing === src && isVideo(src)) return <span className="sch-nostill">▶</span>;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={missing === src ? src : thumbUrl(src)}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setMissing(src)}
    />
  );
}
