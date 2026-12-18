import React from "react";

export default function StreetSample({ palette }) {
  // A palette key only. Opening Settings never requests map tiles.
  return <svg viewBox="0 0 128 58" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <rect width="128" height="58" fill={palette.land} />
    <path d="M0 0H43L35 13 13 22 0 17ZM91 38 114 32 128 46V58H100Z" fill={palette.park} />
    <g fill="none">
      <path d="M-5 40Q30 41 52 24T135 13" stroke={palette.water} strokeWidth="10" />
      <path d="M4 28 44 12 77 63M26 61 46 36 96 24 113 -3M84 -5 76 24 112 56M91 2 131 28M18 5 38 36 8 56" stroke={palette.road} opacity=".68" strokeWidth="1.25" />
      <path d="M-5 54 46 36 60 12 80 -5M46 36 76 24 134 34" stroke={palette.road} strokeWidth="3" />
    </g>
  </svg>;
}
