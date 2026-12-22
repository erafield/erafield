// The final value may still be in the input when the form is submitted.
export const emptyChips = {items:[], draft:""};
export const validFlagTag = value => value.length>=2 && value.length<=32 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(value);
export const validFlagAlias = value => [...value].length<=80 && !/[\x00-\x1f\x7f-\x9f\ud800-\udfff]/u.test(value);

export function editChips({items},text,isTag,finish=false){
  const parts=text.split(/[,，\r\n]/);
  const draft=finish?"":parts.pop();
  const next=[...items], seen=new Set(items.map(item=>item.toLowerCase()));
  for(const part of parts){
    const value=part.trim(),key=value.toLowerCase();
    if(value&&!seen.has(key)){
      seen.add(key);
      next.push(isTag?key:value);
    }
  }
  return {items:next,draft};
}
export const chipValues=(state,isTag)=>editChips(state,state.draft,isTag,true).items;
