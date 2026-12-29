import React from "react";
import ColorPicker from "./ColorPicker.jsx";
import {borderPresets,borderStyle,styles} from "./borderStyle.js";
import "./borderStyle.css";

const labels=["Solid","Dashed","Dotted","Soft edge","Blended country colours","Hidden"];
export default function BorderStyleEditor({value,scenario,onChange,player=false}) {
  const selection=borderStyle(value);
  const current=selection||borderStyle(scenario)||borderPresets.Modern;
  const patch=next=>onChange({...current,...next});
  const {style,width,opacity,colour}=current;
  const national=style==="national", soft=style==="soft"||national;
  const line="M135 -5L146 14 128 25 134 37 121 51 149 64 140 87";
  const chosen=Object.keys(borderPresets).find(key=>Object.entries(borderPresets[key]).every(([k,v])=>v===current[k]));
  return <section className="ef-border-appearance" aria-label="Country borders">
    <strong>Country borders</strong>
    <svg viewBox="0 0 280 80" aria-label="Border preview" role="img">
      <rect width="280" height="80" fill="#627c87"/>
      <path d={line+"H0V-5Z"} fill="#bc965a"/>
      {style!=="hidden"&&<g style={{filter:soft?"blur("+width+"px)":undefined}} opacity={opacity/100} strokeLinejoin="round" strokeLinecap="round" fill="none">
        {national&&<path d={line} stroke="#754c22" strokeWidth={width*4}/>}
        <path d={line} stroke={national?"#264b68":colour} strokeWidth={width*1.65}
          strokeDasharray={style==="dashed"?[width*7,width*5].join(" "):style==="dotted"?".1 "+width*4:undefined}/>
      </g>}
    </svg>
    <div>
      <label>Preset<select value={selection?chosen||"custom":"default"} onChange={e=>onChange(borderPresets[e.target.value]||null)}>
        <option value="default">{player?"Scenario default":"Game default"}</option>
        {Object.keys(borderPresets).map(key=><option key={key}>{key}</option>)}
        <option value="custom" disabled>Custom</option>
      </select></label>
      <label>Style<select value={style} onChange={e=>patch({style:e.target.value})}>
        {styles.map((v,i)=><option key={v} value={v}>{labels[i]}</option>)}
      </select></label>
      {style!=="hidden"&&<>
        {!national&&<label>Colour<ColorPicker aria-label="Border colour" value={colour} onChange={colour=>patch({colour})}/></label>}
        <label>Width {width}x<input type="range" min=".25" max="5" step=".05" value={width} onChange={e=>patch({width:Number(e.target.value)})}/></label>
        <label>Opacity {opacity}%<input type="range" min="0" max="100" value={opacity} onChange={e=>patch({opacity:Number(e.target.value)})}/></label>
      </>}
    </div>
    <small>{player?"Changes apply on this device. Choose Scenario default to follow the map creator.":"This appearance travels with the scenario. Province lines and selection guides stay visible while editing."}</small>
  </section>;
}
