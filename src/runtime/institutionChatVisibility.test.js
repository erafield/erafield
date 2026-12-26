import test from "node:test";
import assert from "node:assert/strict";
import { filterChatsVisibleToPolity } from "./institutionChatVisibility.js";

const world = () => ({
  institutions: {
    byId: {
      "african-union": {
        id: "african-union", name: "African Union", status: "active",
        members: [{ polity: "Ethiopia", status: "member" }, { polity: "Kenya", status: "member" }],
      },
      nato: {
        id: "nato", name: "NATO", status: "active",
        members: [{ polity: "Republic of Latvia", status: "member" }, { polity: "Estonia", status: "member" }],
      },
      "observer-forum": {
        id: "observer-forum", name: "Observer Forum", status: "active",
        members: [{ polity: "Republic of Latvia", status: "observer" }, { polity: "Estonia", status: "member" }],
      },
      "suspended-forum": {
        id: "suspended-forum", name: "Suspended Forum", status: "active",
        members: [{ polity: "Republic of Latvia", status: "suspended" }, { polity: "Estonia", status: "member" }],
      },
    },
  },
});

const chat = (id, institutionId = "", more = {}) => ({
  id, status: "open", countries: [{ name: "Ethiopia" }], messages: [], ...(institutionId ? { institutionId } : {}), ...more,
});

test("A17 live Latvia regression: Ethiopia's African Union Council stays canonical but cannot notify Latvia", () => {
  const raw = [
    chat("institution-channel-african-union", "african-union"),
    chat("institution-channel-nato", "nato"),
    chat("direct-ethiopia"),
    chat("latvia-accession", "african-union", { lifecycleInstitutionId: "african-union", lifecycleCaseIds: ["case-1"] }),
  ];
  const before = structuredClone(raw);
  assert.deepEqual(
    filterChatsVisibleToPolity(raw, world(), "Republic of Latvia").map((entry) => entry.id),
    ["institution-channel-nato", "direct-ethiopia", "latvia-accession"],
  );
  assert.deepEqual(raw, before, "visibility projection must not edit native Council state");
});

test("A17: observers receive a Council channel but suspended members and outsiders do not", () => {
  const rows = [
    chat("observer", "observer-forum"), chat("suspended", "suspended-forum"),
    chat("missing", "unknown-institution"), chat("normal"),
  ];
  assert.deepEqual(filterChatsVisibleToPolity(rows, world(), "Republic of Latvia").map(x => x.id),
    ["observer", "normal"]);
  assert.deepEqual(filterChatsVisibleToPolity(rows, {}, "Republic of Latvia").map(x => x.id),
    ["normal"], "absence of valid current world data fails closed for institutional channels");
  assert.deepEqual(filterChatsVisibleToPolity(rows, world(), "").map(x => x.id),
    ["normal"], "no player identity cannot authorize a council message");
});

test("A17: member-country aliases use existing canonical identity rather than requiring prose equality", () => {
  const state = world();
  state.polityOverrides = { "Republic of Latvia": { name: "Republic of Latvia", aliases: ["Latvia"] } };
  const chats = [chat("nato", "nato"), chat("au", "african-union")];
  assert.deepEqual(filterChatsVisibleToPolity(chats, state, "Latvia").map(x => x.id), ["nato"]);
});
