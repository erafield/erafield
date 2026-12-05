import React from "react";

// Shared line vocabulary; all paths are local and decorative unless a label is supplied.
// Extend this finite set with later workspaces, not unreviewed external icon assets.
// i18n-ignore: vector path coordinates, not interface prose.
const PATHS = Object.freeze({
  info: "M12 11v5m0-8h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  search: "M16.5 16.5 21 21M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Z",
  close: "m6 6 12 12M18 6 6 18",
  chevron: "m9 6 6 6-6 6",
  check: "m5 12 4 4 10-10",
  settlement: "M3 21h18M5 21V10l7-6 7 6v11M9 21v-6h6v6M9 11h6",
  military: "M12 3 4 6v6c0 5 5 8 8 9 3-1 8-4 8-9V6Z M9 12l2 2 4-4",
  resource: "M3 18h18M5 18l7-14 7 14M8 12h8",
  infrastructure: "M3 19h18M3 15h18M5 15V7m14 8V7M5 8q7 8 14 0M9 15v4m6-4v4",
  "industry-science": "M3 21V10l6 4v-4l6 4V3h4l2 18ZM7 18h2m4 0h2m3 0h1",
  diplomatic: "M3 21h18M4 9l8-5 8 5H4Zm2 2v7m6-7v7m6-7v7",
  landmark: "M4 21h16M8 18h8M10 18l1-14h2l1 14",
  book: "M12 5v15M3 4h5c2 0 4 1 4 3 0-2 2-3 4-3h5v15h-5c-2 0-4 0-4 2 0-2-2-2-4-2H3Z",
  globe: "M3 12h18M12 3c-3 3-4 6-4 9s1 6 4 9c3-3 4-6 4-9s-1-6-4-9Zm9 9a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
});

export default function AtlasIcon({ name, label }) {
  const d = Object.hasOwn(PATHS, name) ? PATHS[name] : null;
  if (!d) return null;
  return (
    <svg className="ef-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" focusable="false"
      role={label ? "img" : undefined} aria-label={label || undefined} aria-hidden={label ? undefined : true}>
      <path d={d} />
    </svg>
  );
}
