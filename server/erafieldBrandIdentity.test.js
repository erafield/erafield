import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { UI_THEME_STORAGE_KEY, uiThemeTokens, uiContrastRatio, validateUiPalette, UI_THEME_PRESETS } from "../src/runtime/uiTheme.js";
import { buildShowsUpdateNotices } from "../src/Game/GameUI/updates/updateNotices.js";

const read = p => readFileSync(new URL("../" + p, import.meta.url));
test("renderer brand assets have the owned native mark as their source", () => {
  const logo = read("public/logo.png");
  assert.deepEqual(logo, read("build-erafield/icon.png"));
  assert.equal(createHash("sha256").update(logo).digest("hex"), "8540b6ebd6a87bececa0e55d06eccf35e6c009abd1d66d71770859c4ba74a573");
  for (const size of [16,32,48,192,512]) {
    const png = read("public/icon-" + size + ".png");
    assert.equal(png.subarray(0,8).toString("hex"),"89504e470d0a1a0a");
    assert.equal(png.readUInt32BE(16),size);
    assert.equal(png.readUInt32BE(20),size);
  }
  const manifest=JSON.parse(read("public/manifest.json"));
  assert.equal(manifest.name,"erafield");
  assert.equal(manifest.short_name,"erafield");
  assert.equal(manifest.start_url,"./");
  for(const icon of manifest.icons) {
    assert.match(icon.src,/^\.\/icon-\d+\.png$/);
    assert.ok(read("public/"+icon.src.slice(2)).length);
  }
  const html=read("index.html").toString();
  assert.match(html,/<title>erafield<\/title>/);
  assert.match(html,/noindex,nofollow/);
  assert.doesNotMatch(html,/<meta[^>]+(?:https?:\/\/|Pax Historia)/i);
});
test("Living Atlas is opt-in chrome, with stable persistence and readable text",()=>{
  const palette=UI_THEME_PRESETS.find(x=>x.id==="atlas");
  assert.equal(validateUiPalette(palette.colors),"");
  const t=uiThemeTokens({preset:"atlas"});
  assert.equal(t["--oh-ui-bg"],"#101D20");
  assert.equal(t["--oh-ui-surface"],"#162C32");
  assert.equal(t["--oh-ui-accent"],"#D4B46A");
  assert.equal(t["--oh-ui-active"],"#28484B");
  for(const bg of ["--oh-ui-bg","--oh-ui-surface","--oh-ui-raised","--oh-ui-active"]) {
    assert.ok(uiContrastRatio(t["--oh-ui-text"],t[bg])>=7,bg);
    assert.ok(uiContrastRatio(t["--oh-ui-accent"],t[bg])>=4.5,bg);
  }
  assert.ok(uiContrastRatio(t["--oh-ui-muted"],t["--oh-ui-surface"])>=4.5);
  assert.ok(uiContrastRatio("#B6C7C2",t["--oh-ui-active"])>=4.5);
  assert.equal(UI_THEME_STORAGE_KEY,"openhistoria:ui-theme:v1");
  assert.deepEqual(uiThemeTokens({preset:"default"}),{});
  assert.deepEqual(Object.keys(t),Object.keys(uiThemeTokens({preset:"midnight"})));
});
test("inherited release announcements cannot appear automatically in private builds",()=>{
  for(const key of ["VITE_ERAFIELD_PRIVATE_DESKTOP","VITE_ERAFIELD_PRIVATE_WEB"]) {
    for(const value of [true,"1"]) assert.equal(buildShowsUpdateNotices({[key]:value}),false);
  }
  assert.equal(buildShowsUpdateNotices({}),true);
  assert.match(read("src/App.jsx").toString(),/if \(PRIVATE_BUILD\) return \{ updates: \[\], preview: false \};\s*const asked/);
});
