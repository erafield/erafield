import React from "react";

export default function StreetSample({ palette }) {
  // A palette key only. Opening Settings never requests map tiles.
  if (palette.satellite) return <svg viewBox="0 0 128 58" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <rect width="128" height="58" fill={palette.water} />
    <path d="M0 0H107L96 9 100 19 90 21 81 17 74 25 86 31 70 34 62 45 52 41 46 58H0Z" fill={palette.park} />
    <path d="M0 5 31 0 53 13 40 20 24 16 15 28 0 24ZM25 58 30 39 61 24 71 33 55 42 39 42 37 58ZM91 38 101 32 109 40 96 44Z" fill={palette.land} />
    <path d="M11 0Q41 35 71 36T81 51" fill="none" stroke={palette.water} strokeWidth="2"/>
  </svg>;
  return <svg viewBox="0 0 128 58" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <rect width="128" height="58" fill={palette.land} />
    <path d="M0 0H43L35 13 13 22 0 17ZM91 38 114 32 128 46V58H100Z" fill={palette.park} />
    <g fill="none">
      <path d="M-5 40Q30 41 52 24T135 13" stroke={palette.water} strokeWidth="10" />
      <path d="M4 28 44 12 77 63M26 61 46 36 96 24 113 -3M84 -5 76 24 112 56M91 2 131 28M18 5 38 36 8 56" stroke={palette.road} opacity=".68" strokeWidth="1.25" />
      <path d="M-5 54 46 36 60 12 80 -5M46 36 76 24 134 34" stroke={palette.road} strokeWidth="3" />
    </g>
    {palette.administrative && <path d="M24 0 41 23 73 31 90 58" stroke={palette.border} strokeWidth="2" fill="none" strokeDasharray="5 2"/>}
  </svg>;
}
