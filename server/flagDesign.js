// Files are data, never user-supplied SVG markup. Both flag stores enforce
// the same schema and the renderer validates again before building vectors.
export const emblems = ["ship","rose","anchor","sun","crown","star","disc","stripe","diamond"];
export const divisions = ["plain","waves","horizontal","vertical","bicolour","cross","saltire","diagonal","chevron"];
export const ratios = ["5:3","3:2","2:1","4:3","1:1"];
const colour = v => typeof v === "string" && /^#[a-fA-F0-9]{6}$/.test(v);
const between = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
export function flagDesign(input) {
  function check(ok) { if (!ok) throw Error("Invalid flag design."); }
  if(input?.version===2)return vectorDesign(input);
  check(input?.version===1 && divisions.includes(input.division) && ratios.includes(input.ratio));
  check(Array.isArray(input.colours) && input.colours.length===3 && input.colours.every(colour));
  check(Array.isArray(input.layers) && input.layers.length<=16);
  const layers = input.layers.map(layer=>{
    const {symbol,fill,x,y,size,angle} = layer || {};
    check(emblems.includes(symbol) && colour(fill) && between(x,0,100) && between(y,0,100)
      && between(size,5,200) && between(angle,-180,180));
    return {symbol,fill,x,y,size,angle};
  });
  return {version:1,division:input.division,ratio:input.ratio,colours:[...input.colours],layers};
}

export const shapes = ["rectangle","ellipse","triangle","diamond","pentagon","hexagon","octagon","shield","crescent","cross","bolt","heart","arrow","ring","chevron","star","sunburst","maple","flower","wheel"];
export const devices = ["mx","br-band","br-stars","gb-white","gb-red","za","bt","gb-wls","lk-lion","lk-leaves","kz","tm-carpet","tm-moon"];
export const fonts = ["Montserrat","Crimson Text","Georgia","Arial","Courier New","Impact"];
export const projectLimit=1_500_000;
export const boardWidth=ratio=>{const [w,h]=ratio.split(":").map(Number);return 600*w/h;};
const id=v=>typeof v==="string"&&/^[a-z0-9_-]{1,48}$/i.test(v);
const line=(s,n)=>typeof s==="string"&&s.length<=n&&!/[\x00-\x1f\x7f]/.test(s);
export function vectorDesign(input) {
  function check(ok){if(!ok)throw Error("Invalid vector flag design.");}
  check(typeof input?.ratio==="string"&&/^[1-9]\d{0,2}:[1-9]\d{0,2}$/.test(input.ratio)&&boardWidth(input.ratio)>=150&&boardWidth(input.ratio)<=2400);
  check(Array.isArray(input.layers)&&input.layers.length<=160);
  const ids=new Set(),masks=new Set();
  let points=0,bytes=0;
  const layers=input.layers.map(raw=>{
    check(raw&&id(raw.id)&&!ids.has(raw.id));ids.add(raw.id);
    const {type,id:key,x,y,w,h,fill,angle=0,opacity=100,stroke="#000000",sw=0,radius=0,outlineOnly=false,
      gradient=null,flipX=false,flipY=false,hidden=false,locked=false,clip=null,group=null,name=type}=raw;
    const valid=(n,min,max)=>Number.isFinite(n)&&n>=min&&n<=max;
    check([...shapes,"symbol","device","text","path","image"].includes(type)&&line(name,80));
    check(valid(w,.1,12000)&&valid(h,.1,12000)&&valid(x,-24000,24000)&&valid(y,-24000,24000)&&valid(angle,-360,360));
    check(valid(opacity,0,100)&&colour(fill)&&colour(stroke)&&valid(sw,0,100)&&valid(radius,0,50)&&(!gradient?gradient===null:colour(gradient)));
    check([flipX,flipY,hidden,locked,outlineOnly].every(f=>typeof f==="boolean")&&(group===null||id(group))&&(clip===null||id(clip)&&clip!==key));
    const a={id:key,type,name,x,y,w,h,fill,angle,opacity,stroke,sw,radius,gradient,outlineOnly,flipX,flipY,hidden,locked,clip,group};
    if(raw.symbol!==undefined)check(type==="symbol"&&emblems.includes(raw.symbol));
    if(type==="symbol"){check(emblems.includes(raw.symbol));a.symbol=raw.symbol;}
    if(type==="device"){
      check(devices.includes(raw.device));a.device=raw.device;
      const colours=Object.entries(raw.paints??{});
      check(colours.length<=128&&colours.every(([k,v])=>colour(k)&&colour(v)));a.paints=Object.fromEntries(colours);
    }
    if(type==="text"){
      check(line(raw.text,240)&&fonts.includes(raw.font)&&valid(raw.bend,-100,100));
      Object.assign(a,{text:raw.text,font:raw.font,bend:raw.bend});
    }
    if(type==="image"){
      const png=raw.png;check(typeof png==="string"&&png.length<projectLimit&&/^data:image\/png;base64,iVBORw0KGgo[a-zA-Z0-9+/]+={0,2}$/.test(png));
      bytes+=png.length;check(bytes<=projectLimit);a.png=png;
    }
    if(type==="path"){
      check(typeof raw.closed==="boolean"&&Array.isArray(raw.rings)&&raw.rings.length>0&&raw.rings.length<=256);
      a.closed=raw.closed;
      a.rings=raw.rings.map(r=>{
        check(Array.isArray(r)&&r.length>=2&&(points+=r.length)<=12000);
        return r.map(p=>{check(Array.isArray(p)&&(p.length===2||p.length===6)&&p.every(n=>valid(n,-2000,2000)));return [...p];});
      });
    }
    if(shapes.includes(type)||type==="path"&&a.closed)masks.add(key);
    return a;
  });
  check(layers.every(l=>!l.clip||masks.has(l.clip)&&!layers.find(m=>m.id===l.clip).clip));
  const result={version:2,ratio:input.ratio,layers};
  check(JSON.stringify(result).length<projectLimit);
  return result;
}
