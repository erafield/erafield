// The renderer module lives for a launch, across React remounts and refreshes.
// Keep the original editorial order for the supporting scenarios.
const launchDraw=Math.random();
export function spotlight(rows,draw=launchDraw){
 const unique=new Map();
 for(const row of rows){
  if(!unique.has(row.scenarioId))unique.set(row.scenarioId,row);
  if(unique.size===5)break;
 }
 const list=[...unique.values()];
 if(list.length<2)return list;
 const index=Math.floor(draw*list.length);
 return [list[index],...list.slice(0,index),...list.slice(index+1)];
}
