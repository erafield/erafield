/*! erafield | Scenario flags shared by campaign institution surfaces. AGPL-3.0-or-later. */
import React,{createContext,useContext,useEffect,useMemo,useState} from "react";
import {getNationFlags} from "../../runtime/assets.js";
import {buildPolityIdentityIndex} from "../../runtime/polityIdentity.js";
import {resolvePolityFlag} from "../../runtime/polityFlags.js";
import {bundledFlagUrl} from "../../runtime/countryFlags.js";
import {describeCountry} from "./institutionPresentation.js";

export const CountryContext=createContext(null);
export function useCampaignCountries(world,active){
  const [flags,setFlags]=useState(null);
  useEffect(()=>{
    if(!active)return;
    let live=true;
    getNationFlags().then(value=>{if(live)setFlags(value);}).catch(()=>{if(live)setFlags(null);});
    return ()=>{live=false;};
  },[active]);
  return useMemo(()=>{
    if(!active)return null;
    const index=buildPolityIdentityIndex(world);
    const cache=new Map();
    return polity=>{
      if(!cache.has(polity)){
        const record=world.polityOverrides?.[polity];
        const info=describeCountry(polity,record);
        const {imageUrl}=resolvePolityFlag({polity:{polityKey:polity,name:info.name,code:record?.code||polity},world,flags:flags||{},identityIndex:index});
        cache.set(polity,{...info,url:bundledFlagUrl(imageUrl)});
      }
      return cache.get(polity);
    };
  },[active,world,flags]);
}
export function Country({polity,compact=false}){
  const lookup=useContext(CountryContext);
  const [failed,setFailed]=useState(null);
  const {name,short,url}=lookup?.(polity)??describeCountry(polity);
  return <span className="ia-country" data-no-translate title={name}>
    {url&&failed!==url?<img alt="" loading="lazy" src={url} onError={()=>setFailed(url)}/>:
      <span className="ia-fallback" aria-hidden="true">{Array.from(short).slice(0,2).join("").toUpperCase()}</span>}
    <span><b>{short}</b>{!compact&&short!==name&&<small>{name}</small>}</span>
  </span>;
}
