import React from "react";

// Shared line vocabulary; all paths are local and decorative unless a label is supplied.
// Extend this finite set with later workspaces, not unreviewed external icon assets.
// i18n-ignore: vector path coordinates, not interface prose.
const PATHS = Object.freeze({
  info: "M12 11v5m0-8h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  calendar: "M4 5h16v16H4ZM8 3v4m8-4v4M4 10h16M8 14h2m4 0h2m-8 3h2",
  menu: "M4 6h16M4 12h16M4 18h16",
  exit: "M11 4H4v16h7M9 12h12m-5-5 5 5-5 5",
  advance: "m5 5 7 7-7 7m7-14 7 7-7 7",
  chat: "M4 4h16v13H11l-6 4v-4H4ZM8 9h8m-8 4h6",
  institutions: "M3 9 12 4 21 9H3ZM6 11v7m4-7v7m4-7v7m4-7v7M4 20h16",
  actions: "M8 4H5v18h14V4h-3M8 2h8v5H8Zm0 10 2 2 5-5m-7 9h7",
  social: "M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm2 5h6m-6 12h6",
  spark: "M12 2l2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5Z",
  event: "M4 3h15v18H4Zm4 5h7m-7 4h7m-7 4h5",
  play: "M7 3l14 9-14 9Z",
  undo: "M8 4l-5 5 5 5M3 9h10a6 6 0 0 1 0 12",
  up: "m6 15 6-6 6 6",
  down: "m6 9 6 6 6-6",
  settings: "M4 7h16M4 12h16M4 17h16M8 5v4m8 1v4m-6 1v4",
  sliders: "M6 4v16m6-16v16m6-16v16M3 9h6m0 7h6m0-9h6",
  route: "M5 5h4v4H5ZM15 15h4v4h-4ZM9 7h5a3 3 0 0 1 3 3v5",
  terminal: "M3 5h18v14H3ZM7 9l3 3-3 3m6 0h4",
  search: "M16.5 16.5 21 21M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Z",
  close: "m6 6 12 12M18 6 6 18",
  chevron: "m9 6 6 6-6 6",
  check: "m5 12 4 4 10-10",
  settlement: "M3 21h18M5 21V10l7-6 7 6v11M9 21v-6h6v6M9 11h6",
  stats: "M3 20h18M6 16v-5m6 5V4m6 12V8",
  rankings: "M7 4h10v5a5 5 0 0 1-10 0ZM7 6H3v2a4 4 0 0 0 5 4m9-6h4v2a4 4 0 0 1-5 4m-4 2v5m-4 1h8",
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
