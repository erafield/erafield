// Presentation normalization. Native/server validation remains authoritative.
export function workshopTags(value){
 const tags=[...new Set(value.split(",").map(s=>s.trim().toLowerCase().replace(/\s+/g,"-")).filter(Boolean))];
 if(tags.length>10)return {tags,error:"Use up to 10 tags."};
 if(tags.some(s=>s.length<2||s.length>32||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s)))return {tags,error:"Use tags with 2-32 letters or numbers, separated by hyphens."};
 return {tags,error:null};
}

// Bounded renderer preparation only; hosted normalization is authoritative.
export async function prepareWorkshopArtwork(file){
  if(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>8_000_000)throw Error();
  const bitmap=await createImageBitmap(file);let base64=null;
  try{if(bitmap.width*bitmap.height>8_000_000)throw Error();const scale=Math.min(1,640/bitmap.width,480/bitmap.height);const canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));const ctx=canvas.getContext("2d");ctx.fillStyle="#142629";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);for(const q of [.82,.68,.5,.3]){const candidate=canvas.toDataURL("image/jpeg",q).split(",")[1];if(candidate?.length<=85332){base64=candidate;break;}}}finally{bitmap.close();}
 if(!base64)throw Error();return base64;
}
