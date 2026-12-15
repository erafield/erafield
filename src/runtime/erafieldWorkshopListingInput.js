// Presentation normalization. Native/server validation remains authoritative.
export function workshopTags(value){
 const tags=[...new Set(value.split(",").map(s=>s.trim().toLowerCase().replace(/\s+/g,"-")).filter(Boolean))];
 if(tags.length>10)return {tags,error:"Use up to 10 tags."};
 if(tags.some(s=>s.length<2||s.length>32||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s)))return {tags,error:"Use tags with 2-32 letters or numbers, separated by hyphens."};
 return {tags,error:null};
}
