import {useEffect,useState,useSyncExternalStore} from "react";
import {createPublicCatalogueController,publicCatalogueOriginAllowed} from "../../runtime/erafieldPublicCatalogue.js";
import ErafieldCommunityDiscovery from "./ErafieldCommunityDiscovery.jsx";

function Catalogue({controller,accountController}){
 const state=useSyncExternalStore(controller.subscribe,controller.getSnapshot,controller.getSnapshot);
 if(state.phase==="idle")return <div className="ef-atlas-empty">
  <span className="ef-landing-kicker">Workshop discovery</span><h2 className="ef-heading">Explore a different history</h2><p>Browse publicly available scenario metadata. No account is needed.</p>
  <button type="button" className="ef-button" data-variant="primary" onClick={()=>void controller.search()}>Browse Workshop</button>
 </div>;
 return <>
  {state.featuredError&&<p role="status" className="ef-caption">Featured scenarios are temporarily unavailable.</p>}
  <ErafieldCommunityDiscovery state={state} controller={controller} shellHosted catalogueOnly accountController={accountController}/>
 </>;
}
export default function ErafieldPublicCatalogue({accountController=null}){
 const [controller,setController]=useState(null);
 useEffect(()=>{
  const config={origin:window.location.origin,desktop:[true,"1"].includes(import.meta.env?.VITE_ERAFIELD_PRIVATE_DESKTOP),web:[true,"1"].includes(import.meta.env?.VITE_ERAFIELD_PRIVATE_WEB)};
  if(!publicCatalogueOriginAllowed(config))return;
  const c=createPublicCatalogueController({...config,request:r=>fetch(r)});
  setController(c);
  void c.search();
  return ()=>c.dispose();
 },[]);
 return controller?<Catalogue controller={controller} accountController={accountController}/>:<section className="ef-atlas-empty" aria-label="Workshop unavailable"><span className="ef-landing-kicker">Workshop discovery</span><h2 className="ef-heading">Explore a different history</h2><p>Online catalogue access is not configured in this build.</p><p className="ef-caption">Your local Worlds and Scenarios remain available.</p></section>;
}
