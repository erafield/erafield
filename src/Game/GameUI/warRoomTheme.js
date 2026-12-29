/*! Open Historia — the war room's look: rough steel, brass and red © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The phone drawer, transport and service plates share the desktop palette.
// Retain the exported names so existing tools can still use the same styles.
export const STEEL = Object.freeze({
  plate: "#132327", seam: "#385356", lip: "#385356", sunk: "#101D20",
  sunkLine: "#385356", raised: "#1D353A", raisedTop: "#64847F", raisedSide: "#385356",
});
export const BONE = "#E9E1D2";
export const BONE_SOFT = "#B6C7C2";
export const BONE_FAINT = "#92ACA8";
export const BRASS = "#D4B46A";
export const AMBER = "#E2C680";
export const RED = "#28484B";
export const RED_BRIGHT = "#D4B46A";
export const RED_DARK = "#132327";
export const OLIVE = "#28484B";
export const OLIVE_LINE = "#64847F";
export const STENCIL = '"Montserrat", "Segoe UI", sans-serif';
export const plateStyle = () => ({ backgroundColor: STEEL.plate });
export const rivetStyle = () => ({ display: "none" });

// Words stencilled on the plate: a heading.
export const stencilStyle = {
  color: BRASS,
  fontFamily: '"Crimson Text", Georgia, serif',
  fontSize: "1.1rem",
  fontWeight: 700,
  letterSpacing: "0.035em",
  textTransform: "none",
};

// A key on the panel: raised, bevelled by two lighter edges and two darker,
// and red while it is the one in hand.
export const keyStyle = (on, disabled) => ({
  alignItems: "center",
  background: on ? RED : STEEL.raised,
  borderTop: `1px solid ${on ? RED_BRIGHT : STEEL.raisedTop}`,
  borderLeft: `1px solid ${on ? RED_BRIGHT : STEEL.raisedSide}`,
  borderRight: `1px solid ${STEEL.seam}`,
  borderBottom: `1px solid ${STEEL.seam}`,
  borderRadius: "3px",
  boxShadow: "0 1px 2px rgba(0,0,0,0.5)",
  color: disabled ? BONE_FAINT : BONE,
  cursor: disabled ? "default" : "pointer",
  display: "inline-flex",
  fontFamily: STENCIL,
  fontSize: "0.8rem",
  fontWeight: 700,
  gap: "0.3rem",
  letterSpacing: "normal",
  lineHeight: 1.1,
  opacity: disabled ? 0.55 : 1,
  padding: "0.42rem 0.62rem",
  textTransform: "none",
});

// A tray let into the plate: where a general's card, a plan or the talk lies.
export const trayStyle = (lit = false) => ({
  background: "var(--war-tray, " + STEEL.sunk + ")",
  borderTop: `1px solid ${STEEL.sunkLine}`,
  borderLeft: `1px solid ${STEEL.sunkLine}`,
  borderRight: `1px solid ${lit ? BRASS : STEEL.lip}`,
  borderBottom: `1px solid ${lit ? BRASS : STEEL.lip}`,
  borderRadius: "3px",
});

// What can be pressed in a line of text.
export const linkStyle = {
  background: "none",
  border: "none",
  color: AMBER,
  cursor: "pointer",
  fontFamily: STENCIL,
  fontSize: "var(--war-caption-size, 0.76rem)",
  fontWeight: 700,
  letterSpacing: "normal",
  padding: "0.1rem 0",
  textTransform: "none",
};
