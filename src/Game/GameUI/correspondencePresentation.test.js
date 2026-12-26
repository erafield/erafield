import test from "node:test";
import assert from "node:assert/strict";
import {readCorrespondenceLayout,writeCorrespondenceLayout,remainingUnreadAfterContacts,correspondenceSendKey,readLetterMode,writeLetterMode,composerHeightLimit} from "./correspondencePresentation.js";
test("layout is preference only; blocked storage falls back to split",()=>{
 const map=new Map(),storage={getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v)};
 assert.equal(readCorrespondenceLayout(storage),"split");writeCorrespondenceLayout(storage,"list");
 assert.equal(readCorrespondenceLayout(storage),"list");writeCorrespondenceLayout(storage,"bad");
 assert.equal(readCorrespondenceLayout(storage),"split");
 assert.equal(readCorrespondenceLayout({getItem(){throw Error("blocked");}}),"split");
});
test("letter mode survives remount and is independent of list layout; compact is capped",()=>{const map=new Map(),storage={getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v)};assert.equal(readLetterMode(storage),false);writeLetterMode(storage,true);assert.equal(readLetterMode(storage),true);writeCorrespondenceLayout(storage,"list");assert.equal(readLetterMode(storage),true);writeLetterMode(storage,false);assert.equal(readLetterMode(storage),false);assert.equal(readCorrespondenceLayout(storage),"list");assert.equal(readLetterMode({getItem(){throw Error("blocked");}}),false);assert.equal(composerHeightLimit({letterAvailable:true}),72);assert.equal(composerHeightLimit({letterAvailable:true,maxHeight:40}),40);assert.equal(composerHeightLimit({letterAvailable:true,focusedLetter:true}),192);assert.equal(composerHeightLimit(),192);});
test("mark all contacts read does not clear institutional unread indicators",()=>{
 const unread=new Set(["a","b","institution"]);
 assert.deepEqual([...remainingUnreadAfterContacts(unread,[{id:"a"},{id:"b"}])],["institution"]);
 assert.deepEqual([...unread],["a","b","institution"]);
});
test("expanded letters require explicit modified Enter; IME never sends",()=>{
 const key={key:"Enter"};
 assert.equal(correspondenceSendKey(key),true);
 assert.equal(correspondenceSendKey(key,{touch:true}),false);
 assert.equal(correspondenceSendKey(key,{letter:true}),false);
 assert.equal(correspondenceSendKey({...key,ctrlKey:true},{letter:true}),true);
 assert.equal(correspondenceSendKey({...key,metaKey:true},{letter:true}),true);
 assert.equal(correspondenceSendKey({...key,ctrlKey:true,nativeEvent:{keyCode:229}},{letter:true}),false);
 assert.equal(correspondenceSendKey({...key,ctrlKey:true,nativeEvent:{isComposing:true}},{letter:true}),false);
});
