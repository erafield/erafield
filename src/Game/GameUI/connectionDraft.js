// Private Workbench draft boundary. No storage or network effects until explicit commit.
const fieldsOf = value => ({
    provider: String(value?.provider ?? "gemini"),
    name: String(value?.name ?? ""),
    apiKey: String(value?.apiKey ?? ""),
    endpoint: String(value?.endpoint ?? ""),
    customParams: String(value?.customParams ?? ""),
    toolStrict: value?.toolStrict === true,
    suggestedModel: String(value?.suggestedModel ?? ""),
});
const equal = (a,b) => Object.keys(a).every(key=>a[key]===b[key]);
export const createConnectionDraft = (existing=null, template=null) => {
    const initial=fieldsOf(existing || template);
    return { id: existing?.id ?? null, initial, fields: {...initial} };
};
export const connectionDraftDirty = draft => Boolean(draft && !equal(draft.initial,draft.fields));
export function changeConnectionDraft(draft, field, value) {
    if(!draft || !Object.hasOwn(draft.fields,field) || field==="provider") return draft;
    return {...draft,fields:{...draft.fields,[field]:field==="toolStrict"?value===true:String(value??"")}};
}
export function changeDraftProvider(draft, provider, allowed) {
    if(!draft || !allowed.includes(provider) || draft.fields.provider===provider) return draft;
    // Credentials, endpoint, suggested model and knobs belong to one provider.
    // Saved values remain untouched until Save; switching back never revives a stale key.
    return {...draft,fields:fieldsOf({provider,name:draft.fields.name})};
}
export function connectionDraftHasProviderData(draft) {
    const {apiKey,endpoint,customParams,toolStrict,suggestedModel}=draft.fields;
    return Boolean(apiKey || endpoint || customParams || toolStrict || suggestedModel);
}
const endpointValid = value => {
    if(!value.trim()) return true; // allow deliberately incomplete saved setup
    try {
        const url=new URL(value.trim());
        return /^https?:\/\//i.test(value.trim()) && ["http:","https:"].includes(url.protocol) && !!url.hostname && !url.username && !url.password && !url.hash;
    } catch { return false; }
};
const paramsValid = value => {
    if(!value.trim()) return true;
    try {const v=JSON.parse(value);return v!==null && typeof v==="object"&&!Array.isArray(v);} catch {return false;}
};
export function planConnectionSave(draft, connections, allowed) {
    if(!draft || !allowed.includes(draft.fields.provider)) return {ok:false,reason:"provider"};
    const {id,initial,fields}=draft;
    if(id!==null) {
        const live=connections.find(c=>c.id===id);
        if(!live || !equal(initial,fieldsOf(live))) return {ok:false,reason:"stale"};
    }
    const changed=key=>id===null || initial.provider!==fields.provider || initial[key]!==fields[key];
    if(fields.provider.endsWith("-compatible") && changed("endpoint") && !endpointValid(fields.endpoint)) return {ok:false,reason:"endpoint"};
    if(changed("customParams") && !paramsValid(fields.customParams)) return {ok:false,reason:"params"};
    if(id===null) {
        if(!fields.name.trim() && !fields.apiKey.trim() && !fields.endpoint.trim() && !fields.customParams.trim() && !fields.suggestedModel.trim() && !fields.toolStrict) return {ok:false,reason:"empty"};
        if(connections.some(c=>equal(fields,fieldsOf(c)))) return {ok:false,reason:"duplicate"};
        return {ok:true,kind:"add",fields:{...fields}};
    }
    const patch=Object.fromEntries(Object.entries(fields).filter(([key,value])=>initial[key]!==value));
    // When provider changes, the explicit draft key (even empty) wins; no implicit inherited key.
    if(Object.hasOwn(patch,"provider")) patch.apiKey=fields.apiKey;
    return Object.keys(patch).length ? {ok:true,kind:"update",id,patch} : {ok:true,kind:"unchanged",id};
}
export function commitConnectionDraft(draft, store, allowed) {
    const plan=planConnectionSave(draft,store.getConnections(),allowed);
    if(!plan.ok) return plan;
    if(plan.kind==="unchanged") return {ok:true,id:plan.id,kind:plan.kind};
    if(plan.kind==="add") return {ok:true,id:store.addConnection(plan.fields),kind:plan.kind};
    return store.updateConnection(plan.id,plan.patch) ? {ok:true,id:plan.id,kind:plan.kind} : {ok:false,reason:"stale"};
}
