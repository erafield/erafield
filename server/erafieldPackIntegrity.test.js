// Cheap release regression for the existing localized entries. The full coverage
// target and language-specific assertions remain in runtime/languagePacks.test.js.
import {readFileSync} from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import {SHIPPED_PACK_LANGUAGES} from "../src/runtime/i18n.js";

test("shipped translations retain their placeholders and existing coverage",()=>{
 const read=name=>JSON.parse(readFileSync(new URL("../public/lang/"+name+".json",import.meta.url)));
 const catalog=new Set(read("catalog-en"));
 const tokens=text=>text.match(/\{\{[^{}]+\}\}|\$\{[^{}]+\}/g)?.sort().join(" ")??"";
 for(const lang of SHIPPED_PACK_LANGUAGES){
  const pack=read(lang);
  const count=Object.keys(pack).filter(k=>catalog.has(k)).length;
  const previous=lang==="ru"?20849:["ar","bn","de","es","ur"].includes(lang)?20602:20593;
  assert.ok(count>=previous,lang+" lost translations");
  for(const [key,value] of Object.entries(pack)){
   assert.ok(typeof value==="string"&&value.trim()&&tokens(key)===tokens(value),lang+" / "+key);
  }
 }
});
