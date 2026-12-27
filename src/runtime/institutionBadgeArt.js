// Only compile the fixed artwork below. No names, markup or colors from a
// scenario enter these images. Uploaded logos follow the separate raster path.
const icon = (art, width = 64) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="64" viewBox="0 0 ${width} 64">${art}</svg>`;
  return "data:image/svg+xml," + encodeURIComponent(svg);
};
const spokes = (count, art) => Array.from({ length: count }, (_, i) =>
  `<g transform="rotate(${i * 360 / count} 32 32)">${art}</g>`).join("");
const star = "M0-6 1.6-2 5.7-1.9 2.5.8 3.5 4.9 0 2.7-3.5 4.9-2.5.8-5.7-1.9-1.6-2Z";

// EU and UN flags from the existing Flagpedia set (public/flags/README.md).
// The web build serves them inside /play/. All other designs are original
// small-format symbols for the picker, not official organizational artwork.
const flags = `${import.meta.env?.BASE_URL || "/"}flags/`;
export const BUILTIN_INSTITUTION_LOGOS = Object.freeze({
  eu: flags + "eu.svg",
  nato: icon(`
    <path fill="#12396f" d="M0 0H96V64H0Z"/>
    <g transform="translate(16 0)" stroke="white" fill="none" stroke-width="1.7">
      <circle cx="32" cy="32" r="18"/>
      ${spokes(4, '<path d="M32 2V7M32 10 37 27 32 32 27 27Z" fill="#12396f"/><path d="M32 10V32L27 27Z" fill="white"/>')}
    </g>`, 96),
  csto: icon(`
    <path fill="#1157a2" stroke="#f4c652" stroke-width="2.5" d="M32 3 42 17 58 17 53 33 58 47 42 47 32 61 22 47 6 47 11 33 6 17 22 17Z"/>
    <g fill="#f4c652">${spokes(8, '<path d="M32 12 36 27H28Z"/>')}</g>
    <circle cx="32" cy="32" r="9" fill="#b42835" stroke="white" stroke-width="2"/>
    <path transform="translate(32 32)" d="${star}" fill="#ffdf72"/>`),
  cis: icon(`
    <circle cx="32" cy="32" r="31" fill="#087ec2"/>
    <circle cx="32" cy="19" r="8" fill="#ffd050"/>
    <path fill="none" stroke="white" stroke-width="4" stroke-linecap="round"
      d="M10 19Q11 36 26 41L32 54 38 41Q53 36 54 19M18 20Q20 33 32 36 44 33 46 20M32 32V48"/>`),
  visegrad: icon(`
    <rect width="64" height="64" rx="11" fill="#f4f8fc"/>
    <path fill="#152437" d="M7 10H17L32 43 47 10H57L36 56H28Z"/>
    <g fill="#1273bc"><circle cx="32" cy="10" r="4"/><circle cx="25" cy="19" r="4"/>
      <circle cx="39" cy="19" r="4"/><circle cx="32" cy="28" r="4"/></g>`),
  asean: icon(`
    <circle cx="32" cy="32" r="31" fill="#124b98"/>
    <circle cx="32" cy="32" r="25" stroke="white" stroke-width="3" fill="#d12434"/>
    <path fill="none" stroke="#ffdf40" stroke-width="3" stroke-linecap="round"
      d="M18 22 26 39 22 46M23 18 29 39 27 47M29 15 32 39V48M35 15 32 39M41 18 35 39 37 47M46 22 38 39 42 46M24 37H40"/>`),
  au: icon(`
    <circle cx="32" cy="32" r="31" fill="#08754d"/>
    <g fill="#ffd570">${spokes(16, '<circle cx="32" cy="6" r="1.8"/>')}</g>
    <circle cx="32" cy="32" r="21" fill="white"/>
    <path fill="#08754d" d="M20 19 29 17 33 21 39 21 44 28 50 28 43 35 42 41 36 48 32 49 28 38 29 33 20 34 15 28Z"/>`),
  gcc: icon(`
    <circle cx="32" cy="32" r="29" fill="#fff8df" stroke="#d3a338" stroke-width="4"/>
    <path fill="#136b57" d="M32 8 53 20V44L32 56 11 44V20Z"/>
    <path fill="#f9cb61" d="M31 15V37H17Q26 30 31 15"/>
    <path fill="white" d="M34 20Q42 26 46 37H34ZM17 40H47L41 45H23Z"/>`),
  osce: icon(`
    <rect width="64" height="64" rx="10" fill="#164f92"/>
    <path fill="white" d="M7 32 15 31Q25 23 34 31 30 17 20 9 40 14 43 29L54 24 48 34 57 42 39 38Q21 46 15 35Z"/>
    <circle cx="20" cy="32" r="1.6" fill="#164f92"/>
    <path fill="#91d3f0" d="M9 49H18V54H9ZM21 49H30V54H21ZM33 49H42V54H33ZM45 49H54V54H45Z"/>`),
  un: flags + "un.svg",
  "arab-league": icon(`
    <circle cx="32" cy="32" r="31" fill="#006342"/>
    <g fill="none" stroke="#f3c862" stroke-width="2">
      ${spokes(18, '<rect x="26" y="5" width="12" height="6" rx="3"/>')}
    </g>
    <circle cx="32" cy="32" r="18" fill="#fffcf0"/>
    <path fill="#006342" d="M30 43 31 31Q25 32 21 37 21 29 28 28L19 28Q23 22 30 25L32 19 34 25Q41 22 45 28H36Q43 29 43 37 39 32 33 31L34 43Z"/>`),
  // Five intertwined colors evoke the 2014 group without using a summit logo.
  brics: icon(`
    <circle cx="32" cy="32" r="31" fill="#faf8ef"/>
    ${["#168454", "#27569d", "#e98323", "#c73040", "#192d3e"].map((fill, i) =>
      `<path transform="rotate(${i * 72} 32 32)" fill="${fill}" d="M9 27Q16 3 43 8L34 18Q19 17 9 27Z"/>`).join("")}`),
  sco: icon(`
    <circle cx="32" cy="32" r="31" fill="#ebfaf8"/>
    <g fill="none" stroke="#158ba9" stroke-width="2.5">
      <circle cx="32" cy="28" r="18"/><ellipse cx="32" cy="28" rx="8" ry="18"/>
      <path d="M14 28H50M17 19H47M17 37H47"/>
    </g>
    <path fill="#228552" d="M7 28 15 38 12 37 22 45 18 45 34 54Q11 53 7 28M57 28 49 38 52 37 42 45 46 45 30 54Q53 53 57 28"/>`),
  opec: icon(`
    <rect width="64" height="64" rx="10" fill="#078bc3"/>
    <path fill="white" d="M32 7C26 18 14 29 14 39A18 18 0 0 0 50 39C50 29 38 18 32 7Z"/>
    <path fill="none" stroke="#078bc3" stroke-width="4" stroke-linecap="round" d="M22 37Q21 46 31 49"/>`),
  oecd: icon(`
    <rect width="64" height="64" rx="10" fill="#f8fcfd"/>
    <circle cx="23" cy="32" r="18" fill="#3486ad"/>
    <path fill="none" stroke="#d6e8ed" stroke-width="2" d="M6 32H38M23 15Q7 32 23 49M10 21Q18 27 33 23M10 43Q18 37 33 41"/>
    <path fill="#70ae38" stroke="white" stroke-width="2" d="M21 13H33L47 32 33 51H21L35 32Z"/>
    <path fill="#174980" d="M37 14H47L60 32 47 50H37L50 32Z"/>`),
  wto: icon(`
    <circle cx="32" cy="32" r="31" fill="#fffcf7"/>
    ${["#176cbb", "#dc3d39", "#1a9260"].map((fill, i) =>
      `<path transform="rotate(${i * 120} 32 32)" fill="${fill}" d="M9 42Q3 14 33 6 17 14 9 42M15 46Q13 17 40 8 23 20 15 46Z"/>`).join("")}`),
  mercosur: icon(`
    <rect width="64" height="64" rx="10" fill="white"/>
    <path fill="#14844f" d="M5 56Q24 39 59 42 28 45 5 56Z"/>
    <g fill="#163a89">
      <path transform="translate(32 11)" d="${star}"/><path transform="translate(17 24)" d="${star}"/>
      <path transform="translate(47 22)" d="${star}"/><path transform="translate(32 35)" d="${star}"/>
    </g>`),
});
