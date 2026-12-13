import React, { useId, useLayoutEffect, useRef, useSyncExternalStore, useState } from "react";
import { COVERAGE_PALETTE } from "../Map/vnext/campaignCoveragePreview.js";
import amberMark from "../../assets/erafieldAmberMosaic.svg?inline";
import { campaignArtworkFit, getCampaignPreview, sameCampaignPreviewScope, subscribeCampaignPreview } from "../../runtime/campaignLoadingPresentation.js";
import { formatGameDateReadable } from "../../runtime/gameDates.js";
import { uiString } from "../../runtime/translator.js";
import { capitalCalloutLayout, LOADING_MILESTONES, selectLoadingTip } from "../../runtime/campaignLoadingDetails.js";
import { reduceMotionEnabled } from "../../runtime/mapSettings.js";
import "./atlasCampaignLoading.css";

function LoadingGlobe({animated=false}) {
  const mask=useId();
  return (
    <svg className="ef-loading-globe" viewBox="0 0 320 320" aria-hidden="true">
      <defs><clipPath id={mask}><circle cx="160" cy="160" r="127" /></clipPath></defs>
      <circle cx="160" cy="160" r="153" fill="none" stroke="currentColor" opacity=".25" />
      {animated&&<circle className="ef-loading-globe-accent" cx="160" cy="160" r="153" fill="none" stroke="#efd092" strokeWidth="1.5" strokeLinecap="round" strokeDasharray="104 858" /> }
      <circle cx="160" cy="160" r="127" fill="none" stroke="currentColor" />
      <g clipPath={"url(#"+mask+")"} fill="none" stroke="currentColor">
        {[70,105,160,215,250].map(y => <path key={y} d={"M30 "+y+" Q160 "+(y+(160-y)*.25)+" 290 "+y} />)}
        <g className={animated?"ef-loading-longitudes":undefined}>
          {Array.from({ length: 21 }, (_,i) => <path key={i} d={"M"+(-160+i*40)+" 30 Q"+(-200+i*40)+" 160 "+(-160+i*40)+" 290"} />)}
        </g>
      </g>
    </svg>
  );
}

function TerritoryMap({ map }) {
  const canvas=useRef(null);
  useLayoutEffect(()=>{
    if (map.kind!=="coverage-raster"||!canvas.current) return;
    const ctx=canvas.current.getContext("2d");
    if (!ctx) return;
    const rgba=ctx.createImageData(map.width,map.height);
    // A single static bounded image; no GPU map, new asset or animation.
    const packed=new Uint32Array(rgba.data.buffer);
    const colors=COVERAGE_PALETTE.map(c=>new Uint32Array(Uint8Array.from(c).buffer)[0]);
    const engraved=COVERAGE_PALETTE.map(([r,g,b,a],i)=>new Uint32Array(Uint8Array.from(i===9?[120,62,45,a]:[Math.round(r*.62),Math.round(g*.68),Math.round(b*.70),a]).buffer)[0]);
    for(let i=0;i<map.pixels.length;i++){
      const tone=map.pixels[i];packed[i]=(map.edges?.[i]?engraved[tone]:colors[tone])??0;
    }
    ctx.putImageData(rgba,0,0);
  },[map]);
  return <canvas ref={canvas} className="ef-loading-territory" width={map.width} height={map.height} data-mode={map.frame.mode} data-projection={map.frame.projection.kind} data-target-regions={map.targetRegions} data-context-regions={map.contextRegions} data-player-pixels={map.playerPixels} data-adjacent-pairs={map.adjacentPairs} aria-hidden="true" />;
}

function CapitalCallout({capital,layout,size}) {
  const halo=useId();
  if(!layout)return null;
  const {x,y,font}=layout;
  return <div className="ef-loading-capital" data-capital-name={capital.name} data-capital-x={x} data-capital-y={y}>
    <svg viewBox={"0 0 "+size.width+" "+size.height} aria-hidden="true">
      <defs><radialGradient id={halo}><stop offset="0" stopColor="#ffe4ae" stopOpacity=".23"/><stop offset="1" stopColor="#ffe4ae" stopOpacity="0"/></radialGradient></defs>
      <circle cx={x} cy={y} r={Math.max(35,font*3.1)} fill={"url(#"+halo+")"}/>
      {!layout.markerOnly&&<path className="ef-loading-capital-leader" d={"M"+layout.startX+" "+layout.startY+" L"+layout.elbowX+" "+layout.elbowY+" H"+layout.endX} />}
      <g transform={"translate("+x+" "+y+")"}>
        <circle className="ef-loading-capital-ring" r="10" fill="none"/>
        <path className="ef-loading-capital-star" d="M0 -7 2 -2.3 7 -2.1 3.2 1.2 4.5 6 0 3.1 -4.5 6 -3.2 1.2 -7 -2.1 -2 -2.3Z"/>
      </g>
    </svg>
    {!layout.markerOnly&&<span className="ef-loading-capital-label" data-no-translate="" style={{left:layout.labelX,top:layout.labelY,width:layout.labelWidth,fontSize:font,textAlign:layout.align}}>{capital.name}</span>}
  </div>;
}

function LoadingMilestones({phase}) {
  const index=LOADING_MILESTONES.findIndex(stage=>stage.phase===phase);
  return <div className="ef-loading-milestones" data-phase={phase}>
    {LOADING_MILESTONES.map((stage,i)=><div key={stage.phase} className="ef-loading-milestone" data-state={index<0?"pending":i<index?"complete":i===index?"active":"pending"} aria-current={i===index?"step":undefined}><i/><span>{uiString(stage.label)}</span></div>)}
  </div>;
}
function LoadingTip({openingKey,capabilities}) {
  const [tip]=useState(()=>selectLoadingTip(openingKey,capabilities));
  if(tip.gate!=="core"&&capabilities[tip.gate]!==true)return <div className="ef-loading-tip ef-loading-tip-wait" aria-hidden="true"/>;
  return <div className="ef-loading-tip" data-tip-id={tip.id} data-tip-gate={tip.gate}><span className="ef-loading-kicker">{uiString("Tip")} · {uiString(tip.category)}</span><p>{uiString(tip.text)}</p></div>;
}

function AtlasMapArtwork({map,capital}) {
  const host=useRef(null),legend=useRef(null);
  const [size,setSize]=useState(null);
  useLayoutEffect(()=>{
    const el=host.current;if(!el)return;
    const measure=()=>{
      const {width,height}=el.getBoundingClientRect();
      const key=legend.current?.getBoundingClientRect();
      const legendWidth=key?.width??150,legendHeight=key?.height??34,inset=Math.min(44,Math.max(16,globalThis.innerWidth*.02));
      setSize(old=>old?.width===width&&old?.height===height&&old.legendWidth===legendWidth&&old.legendHeight===legendHeight&&old.inset===inset?old:{width,height,legendWidth,legendHeight,inset});
    };
    measure();
    const observer=new ResizeObserver(measure);observer.observe(el);if(legend.current)observer.observe(legend.current);
    return ()=>observer.disconnect();
  },[]);
  const fit=campaignArtworkFit(map,size?.width,size?.height);
  const layout=capitalCalloutLayout(capital,map,fit,size?.width,size?.height,size?{width:size.legendWidth,height:size.legendHeight,inset:size.inset}:undefined);
  return <div ref={host} className="ef-loading-artwork-host" data-fit={fit?.fit??"contain"}>
    <div className="ef-loading-artwork" style={fit?{width:fit.width,height:fit.height}:undefined}>
      <svg className="ef-loading-graticule" viewBox={"0 0 "+map.width+" "+map.height} aria-hidden="true"><path d={map.graticule}/></svg>
      <TerritoryMap map={map}/>
    </div>
    {capital&&layout&&<CapitalCallout capital={capital} layout={layout} size={size}/>}
    <div ref={legend} className="ef-loading-map-key" data-corner={layout?.legendCorner??"bottom-right"}><span/>{uiString("Player territory")}</div>
  </div>;
}

function OptionalFlag({url}) {
  const [failed,setFailed] = useState(false);
  return url&&!failed?<img className="ef-loading-flag" alt="" src={url} onError={()=>setFailed(true)} />:null;
}

export default function AtlasCampaignLoading({ metadata, scope, openingKey, phase, status }) {
  const receipt = useSyncExternalStore(subscribeCampaignPreview,getCampaignPreview,getCampaignPreview);
  const preview = sameCampaignPreviewScope(scope,receipt?.scope) ? receipt.value : null;
  const {gameName="",scenarioName="",countryName="",date="",round}=metadata??{};
  const country=preview?.ownerName||countryName;
  const heading=gameName||scenarioName||country||"erafield";
  const formattedDate=formatGameDateReadable(date);
  const hasMetadata=Boolean(gameName||scenarioName||country||formattedDate);
  const tipKey=openingKey??scope?.openingAt??gameName??"erafield";
  const tipReady=Boolean(preview?.tipCapabilities)||phase==="settling"||phase==="done";
  const animate=!reduceMotionEnabled();
  if (!hasMetadata) return (
    <div className="ef-campaign-loading" data-layout="generic" role="status" aria-live="polite">
      <LoadingGlobe animated={animate} />
      <div className="ef-loading-copy">
        <img src={amberMark} alt="" width="56" height="56" />
        <h1>erafield</h1>
        <p>{uiString(status)}</p>
      </div>
    </div>
  );
  return (
    <div className="ef-campaign-loading" data-layout="atlas" data-preview={preview?.map?"territory":"generic"} role="status" aria-live="polite">
      <div className="ef-loading-editorial">
        <div className="ef-loading-title-stage">
          <LoadingGlobe animated={animate} />
          <div className="ef-loading-title-plate">
            <img className="ef-loading-brand-mark" src={amberMark} alt="" width="56" height="56"/>
            <h1>{heading}</h1>
            {scenarioName&&scenarioName!==heading&&<div className="ef-loading-scenario">{scenarioName}</div>}
          </div>
        </div>
        <div className="ef-loading-identity">
          {formattedDate&&<div className="ef-loading-date"><span className="ef-loading-kicker">{uiString("Campaign date")}</span><div>{formattedDate}</div></div>}
          <OptionalFlag key={preview?.flagUrl||""} url={preview?.flagUrl}/>
          {country&&<div className="ef-loading-polity">{country}</div>}
          {Number.isInteger(round)&&round>0&&<div className="ef-loading-round"><span className="ef-loading-kicker">{uiString("Round")}</span><strong>{round}</strong></div>}
        </div>
        <div className="ef-loading-footer">
          <div className="ef-loading-status"><span className="ef-loading-kicker">{uiString("Loading campaign")}</span><LoadingMilestones phase={phase}/><p>{uiString(status)}</p></div>
          {tipReady?<LoadingTip key={tipKey} openingKey={tipKey} capabilities={preview?.tipCapabilities??{}}/>:<div className="ef-loading-tip ef-loading-tip-wait" aria-hidden="true"/>}
        </div>
      </div>
      <div className="ef-loading-map" aria-hidden="true">
        {preview?.map?<AtlasMapArtwork map={preview.map} capital={preview.capital}/> :<LoadingGlobe animated={animate} />}
      </div>
    </div>
  );
}
