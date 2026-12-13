/*! OpenHistoria — read-only institution Council visibility for player-facing chat surfaces.
 * Council participation comes from canonical institution membership, never from
 * a persisted chat's group recipients (which can include other countries).
 * This projects visibility; it does not redact, close, rewrite or delete chats.
 */
import { institutionsForPolity } from "./institutions.js";

const clean = (value) => String(value ?? "").trim();
const list = (value) => Array.isArray(value) ? value : [];

export const isPrivateCouncilChat = (chat) => Boolean(clean(chat?.institutionId))
  && !(clean(chat?.lifecycleInstitutionId) && list(chat?.lifecycleCaseIds).length);

// Lifecycle negotiations are distinct diplomatic conversations. An applicant
// does not have to be an institution member in order to read its own application.
export const filterChatsVisibleToPolity = (chats, world, playerPolity) => {
  const rows = list(chats);
  if (!rows.some(isPrivateCouncilChat)) return rows;
  const memberIds = new Set(
    clean(playerPolity) && world && typeof world === "object"
      ? institutionsForPolity(world, playerPolity, { includeSuspended: false })
        .map((entry) => clean(entry?.institution?.id))
        .filter(Boolean)
      : [],
  );
  return rows.filter((chat) =>
    !isPrivateCouncilChat(chat) || memberIds.has(clean(chat.institutionId))
  );
};
