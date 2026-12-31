/*! erafield | Local World Editor military draft and opening preview. */
import {useEffect,useLayoutEffect,useMemo,useRef,useState} from "react";
import {downloadScenarioJsonAsset,loadScenarioDetails,saveScenario} from "../../runtime/library.js";
import {formDiffers} from "../../runtime/editorForm.js";
import {previewStartingArmies} from "../../runtime/startingArmiesPreview.js";
import {usePoliticsDomain} from "./DesignerPoliticsPrimitives.jsx";
import {useDesignerDraftNavigation} from "./useDesignerDraftNavigation.jsx";
import {readDeployment,planRoomSave} from "./editorDeployment.js";

export function useRoomDraft({details,form,savedForm,onDetailsChange,parentBusy,onDomainState,navigationRef}){
 const stored=details.data.world;
 const [base,setBase]=useState(stored),[state,set]=useState(()=>({draft:readDeployment(stored),past:[],future:[]}));
 const {draft,past,future}=state;
 const [busy,working]=useState(false),[message,notify]=useState("");
 const conflict=["unitTypes","warSettings","gameDate","allowedUnitTypes"].some(key=>formDiffers(form[key],savedForm[key]));
 const blocked=!!parentBusy||busy||conflict;
 const dirty=useMemo(()=>formDiffers(draft,readDeployment(base)),[draft,base]);
 const world=useMemo(()=>({...base,...draft}),[base,draft]);
 const reset=src=>{setBase(src);set({draft:readDeployment(src),past:[],future:[]});notify("");};
 const discard=()=>reset(stored);
 useEffect(()=>{if(!dirty&&!busy&&stored!==base)reset(stored);},[base,stored,dirty,busy]);
 usePoliticsDomain(onDomainState,busy,dirty);
 const change=patch=>{
  if(blocked)return;
  notify("");
  set(prev=>({draft:{...prev.draft,...patch},past:[...prev.past.slice(-39),prev.draft],future:[]}));
 };
 const history=direction=>{
  if(blocked)return;
  notify("");
  set(s=>direction==="undo"?(s.past.length?{draft:s.past.at(-1),past:s.past.slice(0,-1),future:[s.draft,...s.future]}:s)
    :s.future.length?{draft:s.future[0],past:[...s.past,s.draft],future:s.future.slice(1)}:s);
 };
 const lock=useRef(false);
 const save=async()=>{
  if(blocked||!dirty||lock.current)return false;
  lock.current=true;working(true);notify("");
  try{
   const id=details.scenario.id;
   const fresh=await loadScenarioDetails(id);
   const patch=planRoomSave(fresh.data.world,base,draft);
   if(patch.error)throw Error(patch.error);
   const next=await saveScenario(id,{worldPatch:patch.worldPatch});
   onDetailsChange(next);reset(next.data.world);notify("Deployment saved for new campaigns.");return true;
  }catch(e){notify(String(e.message||e));return false;}
  finally{lock.current=false;working(false);}
 };
 const navigation=useDesignerDraftNavigation({designer:true,dirty,blocked,navigationRef,save,discard});
 useLayoutEffect(()=>{if(navigationRef.current)navigationRef.current.history=history;});
 return {world,draft,dirty,blocked,conflict,change,save,discard,navigation,busy,message,notify,history,undo:past.length>0,redo:future.length>0};
}

export function useOpening({id,date,world,front,loaded,preview}){
 const [geo,setGeo]=useState(null),[snapshot,setSnapshot]=useState(null);
 const complete=front?.sides?.every(row=>row.length);
 const key=complete?JSON.stringify([front.sides,front.war]):"";
 const source=world.customRegions;
 const ordinary=loaded?.regions;
 // The overview map can be coarse. Use the actual campaign geometry when
 // resolving a line, so a misplaced border cannot silently move an army.
 useEffect(()=>{
  if(!id||!ordinary)return;
  let live=true;
  Promise.all([source?downloadScenarioJsonAsset(id,"regionsGeojson"):ordinary,downloadScenarioJsonAsset(id,"citiesGeojson").catch(()=>null)])
   .then(([regions,cities])=>{if(live)setGeo({regions,cities});})
   .catch(()=>{if(live)setGeo({error:"The full map could not be loaded."});});
  return()=>{live=false;};
 },[id,ordinary,source]);
 // Geometry can be reused until the countries change. A deliberate preview
 // rebuilds the exact draft including the latest orders, strengths and rosters.
 const now=useRef(null);
 useLayoutEffect(()=>{now.current={world,front};});
 const savedPreview=preview?world:null;
 useEffect(()=>{
  if(!key||!geo?.regions)return;
  const controller=new AbortController();
  const timer=setTimeout(async()=>{
   try{
    const result=await previewStartingArmies({...now.current,...geo,date,signal:controller.signal});
    if(!controller.signal.aborted)setSnapshot({key,geo,preview,result,source:savedPreview});
   }catch(e){if(!controller.signal.aborted)setSnapshot({key,geo,preview,error:String(e.message||e),source:savedPreview});}
  },preview?0:140);
  return()=>{clearTimeout(timer);controller.abort();};
 },[geo,key,date,preview,savedPreview]);
 const visible=snapshot?.key===key&&snapshot?.geo===geo&&(!preview||snapshot.source===world)?snapshot:null;
 const result=visible?.result;
 return {cities:geo?.cities,records:result?.battlefields??[],rows:result?.fronts??[],issues:result?.issues??[],
  loading:Boolean(key&&!visible&&!geo?.error),error:geo?.error||visible?.error||""};
}
