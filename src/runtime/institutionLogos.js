/*! Open Historia Continuum — institution emblem/logo resolution.
 *
 * Canonical institutions own their explicit presentation choice. Historical
 * reference packs may opt into bundled emblems through badgeKey. We
 * never infer a real organization from a display name or storage id.
 */

import { BUILTIN_INSTITUTION_LOGOS } from "./institutionBadgeArt.js";
export { BUILTIN_INSTITUTION_LOGOS };

const clean = (value) => String(value ?? "").trim();
const slug = (value) => clean(value)
  .toLowerCase()
  .normalize("NFKD")
  .replace(/[\u0300-\u036f]/g, "")
  .replace(/[^a-z0-9]+/g, "-")
  .replace(/^-+|-+$/g, "")
  .slice(0, 72);

const isAllowedLogoUrl = (value) => {
  const url = clean(value);
  if (!url || url.length > 2400) return false;
  if (/^data:image\/(?:png|jpe?g|webp|gif);/i.test(url)) return true;
  if (/^https?:\/\//i.test(url)) return true;
  if (/^(?:\/|\.\.?\/)/.test(url)) return true;
  // Scenario-relative public asset names such as "logos/my-alliance.png".
  if (/^[a-z0-9][a-z0-9_./%+@() -]*\.(?:svg|png|jpe?g|webp|gif)(?:[?#].*)?$/i.test(url)) return true;
  return false;
};

export const normalizeInstitutionLogoUrl = (value) => {
  const url = clean(value);
  return isAllowedLogoUrl(url) ? url.slice(0, 2400) : "";
};

export const institutionLogoUrl = (institution = {}) => {
  const explicit = normalizeInstitutionLogoUrl(
    institution?.logoUrl
      || institution?.logo
      || institution?.emblemUrl
      || institution?.emblem,
  );
  if (explicit) return explicit;

  if (institution?.logoAsset === true && clean(institution?.id)) {
    return `/api/runtime/institution-logo/${encodeURIComponent(clean(institution.id))}`;
  }

  const key = slug(institution?.badgeKey);
  return Object.hasOwn(BUILTIN_INSTITUTION_LOGOS, key) ? BUILTIN_INSTITUTION_LOGOS[key] : "";
};
