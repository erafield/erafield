import {useEffect,useState,useSyncExternalStore} from "react";
import {createPublicCatalogueController,publicCatalogueOriginAllowed} from "../../runtime/erafieldPublicCatalogue.js";
import ErafieldCommunityDiscovery from "./ErafieldCommunityDiscovery.jsx";
import {communityBrowseCache} from "../../runtime/communityBrowseCache.js";
import {browserPublishedCoverStore} from "../../runtime/erafieldPublishedCoverStore.js";

function Catalogue({controller,accountController,onOpenScenarios,showFeatured}){
 const state=useSyncExternalStore(controller.subscribe,controller.getSnapshot,controller.getSnapshot);
 if(state.phase==="idle")return <div className="ef-atlas-empty">
  <span className="ef-landing-kicker">Workshop discovery</span><h2 className="ef-heading">Explore a different history</h2><p>Browse worlds. No account needed.</p>
  <button type="button" className="ef-button" data-variant="primary" onClick={()=>void controller.search()}>Browse Workshop</button>
 </div>;
 return <>
  <ErafieldCommunityDiscovery state={state} controller={controller} shellHosted catalogueOnly showFeatured={showFeatured} accountController={accountController} onOpenScenarios={onOpenScenarios}/>
 </>;
}
export default function ErafieldPublicCatalogue({accountController=null,onOpenScenarios,showFeatured=true}){
 const [controller,setController]=useState(null);
 useEffect(()=>{
  const config={origin:window.location.origin,desktop:[true,"1"].includes(import.meta.env?.VITE_ERAFIELD_PRIVATE_DESKTOP),web:[true,"1"].includes(import.meta.env?.VITE_ERAFIELD_PRIVATE_WEB)};
  if(!publicCatalogueOriginAllowed(config))return;
  const c=createPublicCatalogueController({...config,editorial:true,showFeatured,browseCache:communityBrowseCache,request:r=>fetch(r),coverStore:browserPublishedCoverStore(config.origin)});
  setController(c);
  void c.search(undefined,{refresh:false});
  return ()=>c.dispose();
 },[showFeatured]);
 return controller?<Catalogue controller={controller} showFeatured={showFeatured} accountController={accountController} onOpenScenarios={onOpenScenarios}/>:<section className="ef-atlas-empty" aria-label="Workshop unavailable"><span className="ef-landing-kicker">Workshop discovery</span><h2 className="ef-heading">Explore a different history</h2><p>Online worlds aren't available.</p><p className="ef-caption">Your local worlds remain available.</p></section>;
}
