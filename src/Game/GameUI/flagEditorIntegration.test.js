import test from "node:test";
import assert from "node:assert/strict";
import {DOMParser} from "@xmldom/xmldom";
import {editorDrawing,templates} from "./flagArt.js";
import {makeLayer,starters} from "./flagTemplates.js";

test("native flag drawing keeps every visible layer selectable in shipped designs",()=>{
  for(const {design} of [...templates,...starters]){
    const root=editorDrawing(design,new DOMParser());
    const ids=Array.from(root.getElementsByTagName("g"),node=>node.getAttribute("data-layer")).filter(Boolean);
    assert.deepEqual(ids,design.layers.filter(l=>!l.hidden).map(l=>l.id));
  }
});

test("flag text stays text and gradients, clipping and emblem references stay local",()=>{
  const text='</textPath><script>1</script><image href="https://invalid.invalid/"/>&';
  const layer=(type,props)=>makeLayer(type,100,100,180,90,"#abcdef",props);
  const design={version:2,ratio:"3:2",layers:[
    layer("rectangle",{id:"box",gradient:"#fedcba"}),
    layer("text",{id:"label",font:"Arial",text,bend:0,clip:"box"}),
    layer("symbol",{id:"emblem",symbol:"rose"}),
  ]};
  const root=editorDrawing(design,new DOMParser());
  const tags=tag=>root.getElementsByTagName(tag);
  assert.equal(tags("textPath")[0].textContent,text);
  assert.equal(tags("script").length+tags("image").length,0);
  assert.equal(tags("use")[0].getAttribute("href"),"#rose");
  assert.equal(tags("linearGradient").length,1);
  assert.equal(tags("clipPath").length,1);
  for(const value of ['<script/>','<g onload="bad"/>','<image href="https://invalid.invalid/"/>','<path fill="url(//invalid.invalid)"/>']){
    const parser={parseFromString:(s,type)=>new DOMParser().parseFromString(s.replace("</svg>",value+"</svg>"),type)};
    assert.throws(()=>editorDrawing(design,parser),/Unexpected|Invalid/);
  }
});
