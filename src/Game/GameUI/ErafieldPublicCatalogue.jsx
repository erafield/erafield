import {useEffect,useState,useSyncExternalStore} from "react";
import {createPublicCatalogueController,publicCatalogueOriginAllowed} from "../../runtime/erafieldPublicCatalogue.js";
import ErafieldCommunityDiscovery from "./ErafieldCommunityDiscovery.jsx";

function Catalogue({controller}){
 const state=useSyncExternalStore(controller.subscribe,controller.getSnapshot,controller.getSnapshot);
 if(state.phase==="idle")return <div className="ef-panel ef-community-section">
  <p>Browse publicly available scenario metadata. No account is needed.</p>
  <button type="button" className="ef-button" data-variant="primary" onClick={()=>void controller.search()}>Browse Workshop</button>
 </div>;
 return <>
  {state.featuredError&&<p role="status" className="ef-caption">Featured scenarios are temporarily unavailable.</p>}
  <ErafieldCommunityDiscovery state={state} controller={controller} shellHosted catalogueOnly/>
 </>;
}
export default function ErafieldPublicCatalogue(){
 const [controller,setController]=useState(null);
 useEffect(()=>{
  const config={origin:window.location.origin,desktop:[true,"1"].includes(import.meta.env?.VITE_ERAFIELD_PRIVATE_DESKTOP),web:[true,"1"].includes(import.meta.env?.VITE_ERAFIELD_PRIVATE_WEB)};
  if(!publicCatalogueOriginAllowed(config))return;
  const c=createPublicCatalogueController({...config,request:r=>fetch(r)});
  setController(c);
  return ()=>c.dispose();
 },[]);
 return controller?<Catalogue controller={controller}/>:<p className="ef-caption">Online catalogue access is not configured in this build.</p>;
}
