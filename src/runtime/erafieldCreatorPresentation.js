// Local UI presentation only: match canonical native ID; never use service URLs,
// names, or a different copy as a substitute for the selected source.
export function creatorLocalPresentation(rows,id){
 if(!Array.isArray(rows)||typeof id!=="string"||!/^[a-z0-9][a-z0-9-]{0,255}$/.test(id))return null;
 const matches=rows.filter(x=>x?.id===id&&!x.missing);
 if(matches.length!==1)return null;
 const row=matches[0],prefix="/api/scenarios/"+encodeURIComponent(id)+"/assets/cover?v=";
 const u=row.coverImageUrl;
 const url=typeof u==="string"&&u.startsWith(prefix)&&/^[A-Za-z0-9_.!~*'()%:-]*$/.test(u.slice(prefix.length))?u:null;
 return {url,date:typeof row.startDate==="string"?row.startDate:null};
}
