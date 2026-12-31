/*! Native starting military records: scoped authoring, no independent map state. */
import {validateStartingArmies} from "../../runtime/startingArmies.js";
import {formDiffers} from "../../runtime/editorForm.js";
import {collectScenarioPoliticalPolities} from "../../runtime/scenarioPolities.js";
import {normalizeScenarioFronts,MAX_SCENARIO_FRONTS,MAX_SCENARIO_SIDES,scenarioFrontCost,scenarioFrontLimit,SCENARIO_STANCES} from "../../runtime/fronts/scenarioFronts.js";
import {MAX_SIDE_MEMBERS,MAX_NAMED_TROOPS,MAX_TROOPS_PER_SIDE,MAX_COMMANDS,BATTLEFIELD_NAME_MAX,GENERAL_NAME_MAX} from "../../runtime/fronts/constants.js";
import {DEPLOY_FORMS} from "../../runtime/fronts/swarms.js";
import {normalizeUnitTypes} from "../../runtime/unitTypes.js";
import {startingUnitEdit,startingUnitPoint,createStartingUnit} from "../../runtime/startingUnitAuthoring.js";
export {startingUnitTypeValue,startingUnitTypePatch,startingUnitEdit} from "../../runtime/startingUnitAuthoring.js";

export const militaryList=(world,key)=>Array.isArray(world?.[key])?world[key]:[];
export const startingFrontsDraft=rows=>normalizeScenarioFronts(rows,{draft:true});
export const deploymentDraft=rows=>({rows,placements:[]});
export const planDeploymentDraftSave=(world,baseline,draft)=>planDeploymentSave(world,baseline,draft.rows,draft.placements);
const fold=value=>String(value??"").trim().toLowerCase();
export function startingMilitaryCountries(world,territoryOnly=false){
 return collectScenarioPoliticalPolities(world).filter(p=>p.active!==false&&(!territoryOnly||p.hasTerritory)).map(p=>({code:p.polityKey,name:String(world?.polityOverrides?.[p.polityKey]?.name||p.polityKey)})).sort((a,b)=>a.name.localeCompare(b.name));
}
export const eligibleStartingUnit=(unit,members)=>Boolean(unit&&typeof unit.id==="string"&&unit.id.length<=120&&unit.id.trim()&&unit.id===unit.id.replace(/\s+/g," ").trim()&&!unit.committedTo&&
 ["infantry","armor","artillery","garrison"].includes(unit.type)&&members.some(name=>fold(name)===fold(unit.ownerCode??unit.owner))&&
 Number.isFinite(unit.lng)&&Number.isFinite(unit.lat)&&startingUnitPoint(unit.lng,unit.lat));

export const startingFrontUsage=rows=>rows.reduce((total,row)=>total+scenarioFrontCost(row),0);
export const frontSideLabel=index=>["Side A","Side B","Side C","Side D","Side E","Side F"][index];
export function allocationShortage(front,index){
 const plan=front.deployment?.[index],minimum=front.sides.length-1;
 if(plan?.mode==="placed")return plan.ids?.length<minimum;
 return front.troops[index]<minimum&&(front.troops[index]>0||plan?.mode==="fill");
}

// All parallel lists share the same side index. Adding or removing a side
// keeps its allies, orders, named formations and army commands together.
const sideDefaults={sides:[],troops:0,stance:"hold",generals:[],forms:"",deployment:null,armies:[]};
export function addFrontSide(front){
 if(!front.war||front.sides.length>=MAX_SCENARIO_SIDES)return front;
 const next={...front};
 for(const [field,empty] of Object.entries(sideDefaults)){
  if(front[field])next[field]=[...front[field],Array.isArray(empty)?[]:empty];
 }
 return next;
}
export function removeFrontSide(front,index){
 if(front.sides.length<=2||!Number.isInteger(index)||!front.sides[index])return front;
 const next={...front};
 for(const field of Object.keys(sideDefaults)){
  if(front[field])next[field]=front[field].filter((_,i)=>i!==index);
 }
 if(!next.forms?.some(Boolean))delete next.forms;
 if(!next.deployment?.some(Boolean))delete next.deployment;
 if(!next.armies?.some(rows=>rows.length))delete next.armies;
 return next;
}

// A multi-sided conflict owns every hostile pairing between its sides.
// Duplicate pairs would leave opening orders and map assignments ambiguous.
function overlappingPair(fronts){
 const pairs=[];
 for(const front of fronts){
  if(!Array.isArray(front?.sides)||!front.sides.every(Array.isArray))continue;
  const sides=front.sides.map(side=>new Set(side.map(fold)));
  const overlaps=(left,right)=>{for(const name of left)if(right.has(name))return true;return false;};
  for(let i=0;i<sides.length;i++)for(let j=i+1;j<sides.length;j++){
   const a=sides[i],b=sides[j],exclusive=sides.length>2||Boolean(front.deployment||front.armistice);
   if(pairs.some(pair=>(exclusive||pair.exclusive)&&(
    overlaps(a,pair.a)&&overlaps(b,pair.b)||overlaps(a,pair.b)&&overlaps(b,pair.a)
   )))return true;
   pairs.push({a,b,exclusive});
  }
 }
 return false;
}

function deploymentIssue(fronts,units){
 if(overlappingPair(fronts))return "Each pair of opposing polities needs its own front. Remove the duplicate pairing.";
 const claimed=new Set(),byId=new Map(),duplicates=new Set();
 for(const unit of units){
  if(byId.has(unit?.id))duplicates.add(unit?.id);
  byId.set(unit?.id,unit);
 }
 for(const front of fronts){
  if(!front?.deployment)continue;
  if(!Array.isArray(front.sides)||!front.sides.every(Array.isArray)||!Array.isArray(front.deployment)||front.deployment.length!==front.sides.length||!Array.isArray(front.troops))return "Review the formation assignments.";
  let total=0;
  for(const [side,plan] of front.deployment.entries()){
   if(!plan)continue;
   if(!["placed","fill"].includes(plan.mode)||!Array.isArray(plan.ids))return "Review the formation assignments.";
   if(plan.mode==="placed"&&allocationShortage(front,side))return "Select at least one formation for each opposing side or choose Fill to total.";
   if(front.sides.length>2&&plan.mode==="placed"&&front.troops[side]!==plan.ids.length)return "The placed formation count must match the selected force.";
   if(plan.mode==="fill"&&(!front.troops[side]||plan.ids.length>front.troops[side]))return "Set a formation total at least as large as the selected force.";
   total+=plan.ids.length;
   if(total>MAX_NAMED_TROOPS)return "This front has too many named formations.";
   for(const id of plan.ids){
    if(duplicates.has(id))return "Starting unit identities are invalid.";
    if(claimed.has(id))return "A formation can start on only one front.";
    if(!eligibleStartingUnit(byId.get(id),front.sides[side]))return "A starting front needs this formation. Check its owner, land type and map position or remove its assignment.";
    claimed.add(id);
   }
  }
 }
 return "";
}
export function frontDraftIssue(rows,world){
 if(rows.length>MAX_SCENARIO_FRONTS||startingFrontUsage(rows)>scenarioFrontLimit(world))return "Too many starting fronts. Increase the front limit in Warfare rules or remove a front.";
 const countries=new Set(startingMilitaryCountries(world,true).map(p=>fold(p.code)));
 for(const front of rows){
  if(!Array.isArray(front?.sides)||front.sides.length<2||front.sides.length>MAX_SCENARIO_SIDES||front.sides.some(side=>!Array.isArray(side)||!side.length))return "Choose at least one polity for each side.";
  const count=front.sides.length;
  const members=front.sides.flat().map(fold);
  if(new Set(members).size!==members.length)return "A polity can belong to only one side of a conflict.";
  if(members.some(p=>!countries.has(p)))return "Every front participant must be active and hold territory on the scenario map.";
  if(!front.war&&(count!==2||front.sides.some(side=>side.length!==1)))return "A fortified border must have exactly one polity on each side.";
  if(front.sides.some(side=>side.length>MAX_SIDE_MEMBERS))return "This side has too many allies.";
  if(typeof front.name!=="string"||front.name.length>BATTLEFIELD_NAME_MAX)return "The front name is too long.";
  if(!Array.isArray(front.troops)||front.troops.length!==count||front.troops.some(n=>!Number.isInteger(n)||n<0||n>MAX_TROOPS_PER_SIDE))return "Review the initial formation counts.";
  if(!Array.isArray(front.stance)||front.stance.length!==count||front.stance.some(s=>!SCENARIO_STANCES.includes(s)||(!front.war||front.armistice)&&s==="advance"))return "Review the starting orders for each side.";
  if(front.forms&&(!Array.isArray(front.forms)||front.forms.length!==count||front.forms.some(f=>f!==""&&!DEPLOY_FORMS.includes(f))))return "Review the deployment form for each side.";
  if(!Array.isArray(front.generals)||front.generals.length!==count||front.generals.some(g=>!Array.isArray(g)||g.length>MAX_COMMANDS||g.some(n=>typeof n!=="string"||n.length>GENERAL_NAME_MAX)))return "Review the commander names.";
  if(front.troops.some((_,i)=>front.deployment?.[i]?.mode!=="placed"&&allocationShortage(front,i)))return "Allow at least one formation per opposing side or choose Automatic allocation.";
 }
 const units=militaryList(world,"units");
 return deploymentIssue(rows,units)||rows.map(row=>validateStartingArmies(row,units)).find(Boolean)||"";
}
export function peaceTransition(front,acceptOrderChange=false,armistice=false){
 if(!armistice&&front.sides.length!==2)return {error:"Remove extra sides before changing this war to a fortified border."};
 if(!armistice&&front.sides.some(side=>side.length>1))return {error:"Remove extra allies before changing this war to a fortified border."};
 const executing=front.armies?.some(rows=>rows.some(army=>army.execute));
 if(!acceptOrderChange&&(executing||front.stance.includes("advance")))return {confirmation:true};
 const border={...front,war:armistice,armistice,stance:front.stance.map(s=>s==="advance"?"hold":s)};
 if(executing)border.armies=front.armies.map(rows=>rows.map(army=>army.execute?{...army,execute:false}:army));
 return {front:border};
}
export function planStartingFrontSave(world,baseline,draft){
 if(formDiffers(militaryList(world,"scenarioFronts"),baseline))return {error:"Starting fronts changed outside this editor. Discard and reopen before saving."};
 const original=startingFrontsDraft(baseline);
 const unsupported=baseline.some((f,i)=>f?.sides?.length>MAX_SCENARIO_SIDES||f?.sides?.length>2&&original[i]?.sides.length!==f.sides.length||
  f?.deployment&&formDiffers(f.deployment,original[i]?.deployment));
 if(world?.scenarioFronts!=null&&!Array.isArray(world.scenarioFronts)||original.length!==baseline.length||unsupported)return {error:"Existing starting front data contains unsupported records. No records were replaced."};
 const error=frontDraftIssue(draft,world);
 if(error)return {error};
 const fronts=normalizeScenarioFronts(draft);
 if(fronts.length!==draft.length)return {error:"An incomplete front cannot be saved."};
 return {worldPatch:{scenarioFronts:fronts}};
}
export function applyDeploymentPlacement(draft,request,world){
 const {rows,placements}=draft;
 const {mode,id,point,fields}=request;
 const position=startingUnitPoint(point?.lng,point?.lat);
 if(!position)return {error:"Choose a valid map position."};
 const existing=rows.find(u=>u.id===id),prior=placements.find(op=>op.id===id);
 let unit,kind;
 if(mode==="place"){
  if(existing)return {error:"Starting unit identities are invalid."};
  const made=createStartingUnit(id,fields,position,normalizeUnitTypes(world.unitTypes),startingMilitaryCountries(world));
  if(made.error)return made;
  unit=made.unit;kind="create";
 }else if(mode==="move"&&existing){
  if(existing.lng===position.lng&&existing.lat===position.lat)return {draft,id};
  unit={...existing,...position};
  if(Object.hasOwn(unit,"regionId"))unit.regionId="";
  kind=prior?.kind==="create"?"create":"move";
 }else return {error:"The selected starting unit is no longer available."};
 return {id,draft:{rows:existing?rows.map(u=>u.id===id?unit:u):[...rows,unit],placements:[...placements.filter(op=>op.id!==id),{id,kind,point:position}]}};
}
export function planDeploymentSave(world,baseline,draft,placements=[]){
 const current=militaryList(world,"units");
 if(formDiffers(current,baseline))return {error:"Starting units changed outside this editor. Discard and reopen before saving."};
 if(world?.units!=null&&!Array.isArray(world.units))return {error:"Existing starting unit data is not a list. No records were replaced."};
 const byId=new Map(baseline.map(u=>[u?.id,u])),ids=new Set(byId.keys());
 if(!Array.isArray(placements)||placements.some(op=>!op||typeof op!=="object"))return {error:"Starting unit identities are invalid."};
 const draftIds=new Set(draft.map(u=>u?.id)),ops=new Map(placements.map(op=>[op.id,op]));
 if(ids.size!==baseline.length||[...ids].some(id=>typeof id!=="string"||!id.trim())||draftIds.size!==draft.length||[...draftIds].some(id=>typeof id!=="string"||!id.trim())||ops.size!==placements.length||placements.some(op=>!draftIds.has(op.id)||op.kind!==(ids.has(op.id)?"move":"create")))return {error:"Starting unit identities are invalid."};
 const types=normalizeUnitTypes(world.unitTypes),countries=startingMilitaryCountries(world);
 const result=[];
 for(const candidate of draft){
  const before=byId.get(candidate.id),op=ops.get(candidate.id);
  const position=op?startingUnitPoint(op.point?.lng,op.point?.lat):null;
  if(op&&(!position||candidate.lng!==position.lng||candidate.lat!==position.lat))return {error:"Choose a valid map position."};
  if(!before){
   if(op?.kind!=="create")return {error:"Starting unit identities are invalid."};
   const made=createStartingUnit(candidate.id,candidate,position,types,countries);
   if(made.error)return made;
   // Only the native scenario-unit fields may enter a newly placed record.
   if(Object.keys(candidate).some(key=>!Object.hasOwn(made.unit,key)))return {error:"Starting unit identities are invalid."};
   if(candidate.status!=="idle"||candidate.source!=="scenario")return {error:"Starting unit identities are invalid."};
   result.push(made.unit);continue;
  }
  if(!formDiffers(candidate,before)){result.push(before);continue;}
  const spatial=op?{...before,...position,...(Object.hasOwn(before,"regionId")?{regionId:""}:{})}:before;
  const patch={};
  for(const key of new Set([...Object.keys(spatial),...Object.keys(candidate)])){
   if(formDiffers(spatial[key],candidate[key]))patch[key]=candidate[key]??(key==="unitType"?"":undefined);
  }
  const edited=startingUnitEdit(spatial,patch,types,countries);
  if(edited.error)return edited;
  if(Object.hasOwn(patch,"name")&&!String(edited.unit.name??"").trim())return {error:"Give the formation a name before saving."};
  for(const key of ["name","composition","note"])if(Object.hasOwn(patch,key))edited.unit[key]=String(edited.unit[key]??"").trim();
  result.push(edited.unit);
 }
 const fronts=militaryList(world,"scenarioFronts");
 const issue=deploymentIssue(fronts,result)||fronts.map(f=>validateStartingArmies(f,result)).find(Boolean);
 if(issue)return {error:issue};
 return {worldPatch:{units:result}};
}
