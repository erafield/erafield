import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = () => readFileSync(new URL("./chat.jsx", import.meta.url), "utf8");

test("Council privacy reads current canonical world before the primary inbox projection", () => {
  const chat = read();
  const worldHook = chat.indexOf('const worldDocument = useRuntimeState("world")');
  const primary = chat.indexOf("filterChatsVisibleToPolity(chats,worldSnapshot,identity.country)");
  assert.ok(worldHook > 0 && worldHook < primary);
  assert.ok(chat.indexOf("withoutUnseenChats(readableChats, unseen)") > primary);
  assert.ok(chat.includes("openChats = allOpenChats.filter(chat=>!isPrivateCouncilChat(chat))"));
});
test("both notification paths enforce actor ownership, membership and campaign guards",()=>{
  const chat = read();
  const watcher = chat.slice(chat.indexOf("const check = async (provided"), chat.indexOf("testExistingChat: async"));
  const diagnostic = chat.slice(chat.indexOf("testExistingChat: async"));
  for (const scope of [watcher, diagnostic]) {
    const projection=scope.indexOf("withoutUnseenChats(filterChatsVisibleToPolity(playerChatsFor(");
    for(const token of ["readWorldStateView()", "readGameData(", "notificationCursorStorageKey()"]) {
      assert.ok(scope.indexOf(token)>=0 && scope.indexOf(token)<projection,token);
    }
    assert.ok(scope.includes("game,world),world,game?.country)"));
  }
  assert.ok(watcher.includes("requestGameKey!==notificationCursorStorageKey()"));
  assert.ok(diagnostic.includes("gameKey!==notificationCursorStorageKey()"));
});
test("conversational polls and agreement disclosures stay in their independent P3 presentation routes", () => {
  const chat = read();
  assert.match(chat, /pollPlacement\.byMessage\.get\(String\(msg\.id/);
  assert.match(chat, /data-diplomacy-deals-drawer="true"/);
});
