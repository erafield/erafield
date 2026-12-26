import {flagDesign} from "../../../server/flagDesign.js";
import {fileToFlagDataUrl} from "../../Editor/flagImage.js";

// Original erafield symbols, centred around (0,0).
const symbols = '<g id="ship"><path d="M-82 -66L-82 76" fill="none" stroke="currentColor" stroke-width="4" stroke-linejoin="round" stroke-linecap="round" /><path d="M-82 -66q-14 -7 -35 1l11 6 -11 8q18 -8 35 -2Z" fill="currentColor" stroke="none" stroke-width="1" stroke-linejoin="round" stroke-linecap="round" /><g transform="translate(-82 -44) scale(1)" ><path d="M-31 0L31 0" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" /><path d="M-26 3H26q-13 23.5 2 47Q0 34 -28 47q14 -23.5 2 -47Z" fill="currentColor" stroke="none" stroke-width="1" stroke-linejoin="round" stroke-linecap="round" /></g><g transform="translate(-82 10) scale(1)" ><path d="M-36 0L36 0" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" /><path d="M-31 3H31q-13 23.5 2 47Q0 34 -33 47q14 -23.5 2 -47Z" fill="currentColor" stroke="none" stroke-width="1" stroke-linejoin="round" stroke-linecap="round" /></g><path d="M0 -108L0 76" fill="none" stroke="currentColor" stroke-width="4" stroke-linejoin="round" stroke-linecap="round" /><path d="M0 -108q-14 -7 -35 1l11 6 -11 8q18 -8 35 -2Z" fill="currentColor" stroke="none" stroke-width="1" stroke-linejoin="round" stroke-linecap="round" /><g transform="translate(0 -86) scale(1)" ><path d="M-42 0L42 0" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" /><path d="M-37 3H37q-13 20.5 2 41Q0 28 -39 41q14 -20.5 2 -41Z" fill="currentColor" stroke="none" stroke-width="1" stroke-linejoin="round" stroke-linecap="round" /></g><g transform="translate(0 -39) scale(1)" ><path d="M-47 0L47 0" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" /><path d="M-42 3H42q-13 20.5 2 41Q0 28 -44 41q14 -20.5 2 -41Z" fill="currentColor" stroke="none" stroke-width="1" stroke-linejoin="round" stroke-linecap="round" /></g><g transform="translate(0 8) scale(1)" ><path d="M-52 0L52 0" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" /><path d="M-47 3H47q-13 20.5 2 41Q0 28 -49 41q14 -20.5 2 -41Z" fill="currentColor" stroke="none" stroke-width="1" stroke-linejoin="round" stroke-linecap="round" /></g><path d="M82 -67L82 76" fill="none" stroke="currentColor" stroke-width="4" stroke-linejoin="round" stroke-linecap="round" /><path d="M82 -67q-14 -7 -35 1l11 6 -11 8q18 -8 35 -2Z" fill="currentColor" stroke="none" stroke-width="1" stroke-linejoin="round" stroke-linecap="round" /><g transform="translate(82 -45) scale(1)" ><path d="M-31 0L31 0" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" /><path d="M-26 3H26q-13 23.5 2 47Q0 34 -28 47q14 -23.5 2 -47Z" fill="currentColor" stroke="none" stroke-width="1" stroke-linejoin="round" stroke-linecap="round" /></g><g transform="translate(82 9) scale(1)" ><path d="M-36 0L36 0" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" /><path d="M-31 3H31q-13 23.5 2 47Q0 34 -33 47q14 -23.5 2 -47Z" fill="currentColor" stroke="none" stroke-width="1" stroke-linejoin="round" stroke-linecap="round" /></g><path d="M-159 69L-82 -56L0 -96L82 -56L155 57M-125 68L-83 -42M120 59L82 -46" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linejoin="round" stroke-linecap="round" /><path d="M-152 64L-112 10L-126 59ZM114 6L146 52L119 48ZM-160 54L-116 69L-59 70L-53 77L73 77L92 64H128L132 55L163 49L137 72L119 79H-115Z" fill="currentColor" stroke="none" stroke-width="1" stroke-linejoin="round" stroke-linecap="round" /><path d="M-127 85H126L105 105Q0 120 -103 105Z" fill="currentColor" stroke="none" stroke-width="1" stroke-linejoin="round" stroke-linecap="round" /><circle cx="-100" cy="94" r="3.8" fill="#143857" stroke="none" stroke-width="1"/><circle cx="-80" cy="94" r="3.8" fill="#143857" stroke="none" stroke-width="1"/><circle cx="-60" cy="94" r="3.8" fill="#143857" stroke="none" stroke-width="1"/><circle cx="-40" cy="94" r="3.8" fill="#143857" stroke="none" stroke-width="1"/><circle cx="-20" cy="94" r="3.8" fill="#143857" stroke="none" stroke-width="1"/><circle cx="0" cy="94" r="3.8" fill="#143857" stroke="none" stroke-width="1"/><circle cx="20" cy="94" r="3.8" fill="#143857" stroke="none" stroke-width="1"/><circle cx="40" cy="94" r="3.8" fill="#143857" stroke="none" stroke-width="1"/><circle cx="60" cy="94" r="3.8" fill="#143857" stroke="none" stroke-width="1"/><circle cx="80" cy="94" r="3.8" fill="#143857" stroke="none" stroke-width="1"/><circle cx="100" cy="94" r="3.8" fill="#143857" stroke="none" stroke-width="1"/></g><g id="rose"><circle cx="0" cy="0" r="78" fill="none" stroke="currentColor" stroke-width="5"/><circle cx="0" cy="0" r="88" fill="none" stroke="currentColor" stroke-width="2"/><g transform="translate(0 0) scale(1)" style="transform:rotate(0deg)"><path d="M0 -114L18 -20L0 -6Z" fill="currentColor" stroke="none" stroke-width="1" stroke-linejoin="round" stroke-linecap="round" /><path d="M0 -114L-18 -20L0 -6Z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" /></g><g transform="translate(0 0) scale(1)" style="transform:rotate(45deg)"><path d="M0 -76L18 -20L0 -6Z" fill="currentColor" stroke="none" stroke-width="1" stroke-linejoin="round" stroke-linecap="round" /><path d="M0 -76L-18 -20L0 -6Z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" /></g><g transform="translate(0 0) scale(1)" style="transform:rotate(90deg)"><path d="M0 -114L18 -20L0 -6Z" fill="currentColor" stroke="none" stroke-width="1" stroke-linejoin="round" stroke-linecap="round" /><path d="M0 -114L-18 -20L0 -6Z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" /></g><g transform="translate(0 0) scale(1)" style="transform:rotate(135deg)"><path d="M0 -76L18 -20L0 -6Z" fill="currentColor" stroke="none" stroke-width="1" stroke-linejoin="round" stroke-linecap="round" /><path d="M0 -76L-18 -20L0 -6Z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" /></g><g transform="translate(0 0) scale(1)" style="transform:rotate(180deg)"><path d="M0 -114L18 -20L0 -6Z" fill="currentColor" stroke="none" stroke-width="1" stroke-linejoin="round" stroke-linecap="round" /><path d="M0 -114L-18 -20L0 -6Z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" /></g><g transform="translate(0 0) scale(1)" style="transform:rotate(225deg)"><path d="M0 -76L18 -20L0 -6Z" fill="currentColor" stroke="none" stroke-width="1" stroke-linejoin="round" stroke-linecap="round" /><path d="M0 -76L-18 -20L0 -6Z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" /></g><g transform="translate(0 0) scale(1)" style="transform:rotate(270deg)"><path d="M0 -114L18 -20L0 -6Z" fill="currentColor" stroke="none" stroke-width="1" stroke-linejoin="round" stroke-linecap="round" /><path d="M0 -114L-18 -20L0 -6Z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" /></g><g transform="translate(0 0) scale(1)" style="transform:rotate(315deg)"><path d="M0 -76L18 -20L0 -6Z" fill="currentColor" stroke="none" stroke-width="1" stroke-linejoin="round" stroke-linecap="round" /><path d="M0 -76L-18 -20L0 -6Z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" /></g><circle cx="0" cy="0" r="14" fill="currentColor" stroke="none" stroke-width="1"/></g><g id="anchor"><path d="M0 -62V91M-47 -40H47M-90 21Q-83 83 0 93Q83 83 90 21" fill="none" stroke="currentColor" stroke-width="15" stroke-linejoin="round" stroke-linecap="round" /><circle cx="0" cy="-83" r="21" fill="none" stroke="currentColor" stroke-width="12"/><path d="M-92 -1L-115 47L-62 32ZM92 -1L115 47L62 32ZM-19 87L0 110L19 87Z" fill="currentColor" stroke="none" stroke-width="1" stroke-linejoin="round" stroke-linecap="round" /></g><g id="sun"><path d="M0 -110L14.81 -74.44L42.1 -101.63L42.17 -63.11L77.78 -77.78L63.11 -42.17L101.63 -42.1L74.44 -14.81L110 0L74.44 14.81L101.63 42.1L63.11 42.17L77.78 77.78L42.17 63.11L42.1 101.63L14.81 74.44L0 110L-14.81 74.44L-42.1 101.63L-42.17 63.11L-77.78 77.78L-63.11 42.17L-101.63 42.1L-74.44 14.81L-110 0L-74.44 -14.81L-101.63 -42.1L-63.11 -42.17L-77.78 -77.78L-42.17 -63.11L-42.1 -101.63L-14.81 -74.44Z" fill="currentColor" stroke="none" stroke-width="1" stroke-linejoin="round" stroke-linecap="round" /><circle cx="0" cy="0" r="56" fill="none" stroke="#143857" stroke-width="7"/></g><g id="crown"><path d="M-110 -62L-58 -20L-37 -72L0 -22L37 -72L58 -20L110 -62L76 45H-76ZM-74 55H74V77H-74Z" fill="currentColor" stroke="none" stroke-width="1" stroke-linejoin="round" stroke-linecap="round" /></g><g id="star"><path d="M0 -110L28.45 -39.16L104.62 -33.99L46.03 14.96L64.66 88.99L0 48.4L-64.66 88.99L-46.03 14.96L-104.62 -33.99L-28.45 -39.16Z" fill="currentColor" stroke="none" stroke-width="1" stroke-linejoin="round" stroke-linecap="round" /></g><circle id="disc" r="120" fill="currentColor"/><rect id="stripe" x="-480" y="-25" width="960" height="50" fill="currentColor"/><path id="diamond" d="M0 -140L120 0 0 140 -120 0Z" fill="currentColor"/>';
export const newLayer = (symbol="ship",fill="#efc673")=>({symbol,fill,x:50,y:48,size:100,angle:0});
export {templates} from "./flagTemplates.js";
import {vectorSvg} from "./flagVector.js";
import {projectLimit,boardWidth,vectorDesign} from "../../../server/flagDesign.js";
export function flagSvg(input,editor=false) {
  if(input.version===2)return vectorSvg(input,symbols,editor);
  const {colours:[a,b,c],layers,ratio,division} = flagDesign(input);
  const [u,v] = ratio.split(":").map(Number), w=480*u/v;
  const rect=(x,y,width,height,fill)=>'<rect x="'+x+'" y="'+y+'" width="'+width+'" height="'+height+'" fill="'+fill+'"/>';
  const path=(d,fill)=>'<path d="'+d+'" fill="'+fill+'"/>';
  const wave=y=>'M0 '+y+'q40 -26 80 0'+ 't80 0'.repeat(9);
  const field={
    plain:"",
    horizontal:rect(0,160,800,160,b)+rect(0,320,800,160,c),
    vertical:rect(800/3,0,800/3,480,b)+rect(1600/3,0,800/3,480,c),
    bicolour:rect(0,240,800,240,b),
    diagonal:path("M0 480L800 0V480Z",b),
    waves:path(wave(366)+"V480H0Z",b)+'<path d="'+wave(366)+'" fill="none" stroke="'+c+'" stroke-width="12"/><path d="'+wave(402)+'" fill="none" stroke="'+c+'" stroke-width="5"/>',
    cross:rect(224,0,120,480,b)+rect(0,180,800,120,b)+rect(248,0,72,480,c)+rect(0,204,800,72,c),
    saltire:'<path d="M0 0L800 480M0 480L800 0" fill="none" stroke="'+b+'" stroke-width="75"/>',
    chevron:rect(0,240,800,240,b)+path("M0 0L320 240L0 480Z",c),
  };
  const art=layers.map(({symbol,fill,x,y,size,angle})=>
    '<g color="'+fill+'" transform="translate('+w*x/100+' '+480*y/100+') rotate('+angle+') scale('+size/100+')"><use href="#'+symbol+'"/></g>'
  ).join("");
  return '<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="480" viewBox="0 0 '+w+' 480"><defs>'+symbols+'</defs><g transform="scale('+w/800+' 1)">'+rect(0,0,800,480,a)+field[division]+'</g>'+art+'</svg>';
}
export const previewFlag = design=>"data:image/svg+xml;charset=utf-8,"+encodeURIComponent(flagSvg(design));
export const renderFlag = design=>fileToFlagDataUrl(new File([flagSvg(design)],"flag.svg",{type:"image/svg+xml"}));

// Keep real SVG hit targets for layer selection. Only parse our own validated
// vector output as XML, never imported markup or a string in an HTML context.
const drawingTags=new Set("svg defs g path circle rect image use text textPath clipPath linearGradient stop".split(" "));
const drawingAttrs=new Set(("xmlns width height viewBox id x y cx cy r d transform style data-layer "+
  "fill fill-rule stroke stroke-width stroke-linejoin stroke-linecap color vector-effect opacity "+
  "x2 y2 offset stop-color clip-path clip-rule href preserveAspectRatio font-family font-size "+
  "font-weight textLength lengthAdjust").split(" "));
export function editorDrawing(design,parser=new DOMParser()){
  const doc=parser.parseFromString(flagSvg(design,true),"image/svg+xml");
  const root=doc.documentElement;
  if(root?.tagName!=="svg"||doc.doctype)throw Error("Invalid flag drawing.");
  for(const node of Array.from(doc.getElementsByTagName("*"))){
    if(node.namespaceURI!=="http://www.w3.org/2000/svg"||!drawingTags.has(node.tagName))throw Error("Unexpected flag element.");
    for(const {name,value} of Array.from(node.attributes)){
      if(!drawingAttrs.has(name))throw Error("Unexpected flag attribute.");
      if(name==="style"&&!/^transform:rotate\(\d+deg\)$/.test(value))throw Error("Unexpected symbol rotation.");
      if(name==="href"){
        const valid=node.tagName==="image"?/^data:image\/(?:png;base64,|svg\+xml;charset=utf-8,)/.test(value)
          :["use","textPath"].includes(node.tagName)&&/^#[\w-]+$/.test(value);
        if(!valid)throw Error("Invalid flag image reference.");
      }
      if(["fill","stroke","color","stop-color","clip-path"].includes(name)&&
        !/^(?:#[a-f0-9]{6}|currentColor|none|url\(#[\w-]+\))$/i.test(value))throw Error("Invalid flag paint.");
    }
  }
  return root;
}

// Exchange editable vector data without accepting executable markup, paths
// or remote imagery. Recreate the PNG locally from the approved primitives.
export function designFile({name,design}) {
  if(typeof name!=="string"||!name.trim()||name.length>80)throw Error("Choose a flag name.");
  return JSON.stringify({format:design.version===2?"erafield-flag/2":"erafield-flag/1",name:name.trim(),design:flagDesign(design)});
}
export function readDesignFile(text) {
  if(typeof text!=="string"||text.length>projectLimit+512)throw Error("Invalid flag file.");
  const value=JSON.parse(text);
  if(![1,2].includes(value?.design?.version)||value.format!=="erafield-flag/"+value.design.version)throw Error("Invalid flag file.");
  const {name,design}=JSON.parse(designFile(value));
  return {name,design};
}

// Preserve the original field exactly, including waves, when upgrading a v1 design.
export async function editable(entry){
 const d=flagDesign(entry.design);
 if(d.version===2)return {...entry,design:d};
 const w=boardWidth(d.ratio);
 const png=await renderFlag({...d,layers:[]});
 const layers=[{id:"field",type:"image",name:"Original field",x:w/2,y:300,w,h:600,fill:d.colours[0],png},
  ...d.layers.map((l,i)=>({id:"old"+i,type:"symbol",symbol:l.symbol,name:l.symbol,fill:l.fill,
  x:w*l.x/100,y:6*l.y,w:(l.symbol==="stripe"?960:240)*l.size/80,h:(l.symbol==="stripe"?50:240)*l.size/80,angle:l.angle}))];
 return {...entry,design:vectorDesign({ratio:d.ratio,layers})};
}
export async function exportLargePng(design,width){
 const image=new Image();
 image.src=previewFlag(design);
 await image.decode();
 const canvas=document.createElement("canvas");
 canvas.width=width;canvas.height=Math.round(width*600/boardWidth(design.ratio));
 if(canvas.height>8192||canvas.height*width>32000000)throw Error("Choose a smaller resolution for this ratio.");
 canvas.getContext("2d").drawImage(image,0,0,canvas.width,canvas.height);
 return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error("PNG export failed."))));
}
