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
