/*! erafield - public campaign evidence boundary. AGPL-3.0-or-later. */
import { isCanonicalGameDate, compareGameDates } from "./gameDates.js";

export const isPublicPoliticalEvidence = row => row && !row.historyEvidenceExcluded && !row.secret && !row.private && !row.hidden && !row.classified &&
  row.public !== false && !row.draft && row.accepted !== false &&
  (row.secrecy == null || row.secrecy === "" || row.secrecy === "public") &&
  (row.visibility == null || row.visibility === "public") &&
  (row.audience == null || Array.isArray(row.audience) && !row.audience.length);

export const visiblePoliticalObservation = (row, through) => isPublicPoliticalEvidence(row) && !row.stale
  && (row.date == null || (isCanonicalGameDate(row.date) &&
    (!isCanonicalGameDate(through) || compareGameDates(row.date,through) <= 0)));
