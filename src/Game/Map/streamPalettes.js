// Shared by the renderer and the offline scenario catalogue. No tile requests.
export const STREAM_STYLES = [
  { id: "liberty", label: "Cartographic", land: "#f8f4f0", water: "#9fc9df", park: "#b9d8ae", road: "#e5aa72" },
  { id: "bright", label: "Bright", land: "#f8f4f0", water: "#a1cbec", park: "#c6e8aa", road: "#f29184" },
  { id: "dark", label: "Dark", dark: true, land: "#15191d", water: "#293c4a", park: "#263832", road: "#888f99" },
  { id: "positron", label: "Positron", land: "#f2f3f0", water: "#c2c8ca", park: "#e6e9e5", road: "#fff", raised: "#d0d3d1" },
  { id: "fiord", label: "Fiord", dark: true, land: "#45516e", water: "#38435c", park: "#4a5c68", road: "#8394bb", raised: "#7684ab" },
  {
    id: "parchment", label: "Parchment", base: "liberty",
    land: "#eedbb3", water: "#82a6a4", park: "#b2b47c", road: "#a64f30",
    ink: "#57371e", minor: "#ffedc8", casing: "#ac875c", block: "#d3b587", raised: "#dbbb88", halo: "#fff0ce",
  },
  {
    id: "blueprint", label: "Blueprint", base: "liberty", dark: true,
    land: "#133962", water: "#081f42", park: "#18516a", road: "#dcfaff",
    ink: "#bcf5ff", minor: "#67b5da", casing: "#1d5d89", block: "#205080", raised: "#4283b4", halo: "#08254a",
  },
];
export const streamPalette = value => STREAM_STYLES.find(item => item.id === value);
export const streamChoice = value => streamPalette(value)?.id ?? "";
