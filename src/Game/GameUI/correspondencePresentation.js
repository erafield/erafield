// erafield presentation-only choices; no thread or world writes.
import { isComposerSendKey } from "../../runtime/composerKeys.js";
const KEY="erafield-correspondence-layout-v1";
export const readCorrespondenceLayout = storage => {
  try {return storage?.getItem(KEY)==="list"?"list":"split";}
  catch{return "split";}
};
export const writeCorrespondenceLayout = (storage,layout) => {
  try {storage?.setItem(KEY,layout==="list"?"list":"split");}catch{/* preference only */}
};
const LETTER_KEY="erafield-correspondence-letter-mode-v1";
export const readLetterMode=storage=>{try{return storage?.getItem(LETTER_KEY)==="expanded";}catch{return false;}};
export const writeLetterMode=(storage,expanded)=>{try{storage?.setItem(LETTER_KEY,expanded===true?"expanded":"compact");}catch{/* preference only */}};
export const composerHeightLimit=({letterAvailable=false,focusedLetter=false,maxHeight=192}={})=>letterAvailable&&!focusedLetter?Math.min(72,maxHeight):maxHeight;
export const localCorrespondenceStorage=()=>{
  try{return typeof window==="undefined"?null:window.localStorage;}catch{return null;}
};
export const correspondenceSendKey = (event,{letter=false,touch=false}={}) =>
  letter ? Boolean((event?.ctrlKey||event?.metaKey)&&isComposerSendKey(event)) : isComposerSendKey(event,{touch});
// Mark all *contacts* read without clearing another workspace's unread state.
export const remainingUnreadAfterContacts = (unread,contacts) => {
  const ids=new Set(contacts.map(chat=>String(chat.id)));
  return new Set([...unread].filter(id=>!ids.has(String(id))));
};
