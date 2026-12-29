/*! Open Historia - a major update's banner c 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import React from "react";
import UpdateEdition from "../UpdateEdition.jsx";
import {useStill} from "../updateKit.jsx";
const brass="#e6c982";
export default function Deployment(props){
 const still=useStill();
 const art=<svg aria-hidden="true" viewBox="0 0 720 112" style={{width:"100%",display:"block",height:"100%",background:"#213d3d"}}>
    <path d="M0 81L90 67 114 77 207 35 277 47 363 32 430 74 481 66 532 84 631 49 720 57V112H0Z" fill="#573e3a"/>
    {Array.from({length:18},(_,i)=><path key={i} d={"M"+(i*42)+" 0v112"} stroke="#d7f0e2" opacity=".08"/>)}
    <path d="M0 36H720M0 76H720" stroke="#d7f0e2" opacity=".08"/>
    <path d="M0 81L90 67 114 77 207 35 277 47 363 32 430 74 481 66 532 84 631 49 720 57" fill="none" stroke={brass} strokeWidth="2"/>
    {[[64,38],[197,14],[349,11],[457,32],[532,45],[656,21],[127,90],[273,70],[401,83],[589,83]].map(([x,y],i)=>
     <g key={x} transform={"translate("+x+" "+y+")"} stroke={i<6?"#97dfcf":"#ffb39e"} strokeWidth="1.7">
      {!still&&<animate attributeName="opacity" from="0" to="1" begin={i*.06+"s"} dur=".4s" fill="freeze"/>}
      <rect width="29" height="16" fill="#0c2022"/><path d="M0 0l29 16M0 16L29 0"/>
     </g>)}
   </svg>;
 return <UpdateEdition {...props} art={art}/>;
}
