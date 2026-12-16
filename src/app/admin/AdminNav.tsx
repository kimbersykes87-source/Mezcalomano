"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const PAGES = [
  { href: "/admin", label: "Overview", match: "" },
  { href: "/admin/shop", label: "Shop", match: "shop" },
  { href: "/admin/email", label: "Email", match: "email" },
  { href: "/admin/acquisition", label: "Acquisition / Press", match: "acquisition" },
  { href: "/admin/social", label: "Social Media", match: "social" },
  { href: "/admin/qr", label: "Box QR", match: "qr" },
  { href: "/admin/venues/review", label: "Venues review", match: "venues/review" },
  { href: "/admin/directory", label: "Directory", match: "directory" },
  { href: "/admin/ai-answers", label: "AI answers", match: "ai-answers" },
  { href: "/admin/social-review", label: "Social review", match: "social-review" },
  { href: "/admin/schedule", label: "Schedule", match: "schedule" },
] as const;

/** Page switcher at the top of every dashboard page (hidden on the login page). */
export default function AdminNav() {
  const path = (usePathname() ?? "").replace(/^\/admin/, "").replace(/^\/|\/$/g, "");
  if (path === "login") return null;
  return (
    <nav className="adm-pages" aria-label="Dashboard pages">
      {PAGES.map((p) => (
        <Link key={p.href} href={p.href} aria-current={p.match === path ? "page" : undefined}>
          {p.label}
        </Link>
      ))}
    </nav>
  );
}
