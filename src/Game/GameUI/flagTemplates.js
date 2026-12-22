import {vectorDesign,boardWidth} from "../../../server/flagDesign.js";
export const layerId=()=>"l"+crypto.randomUUID().replaceAll("-","");
export function makeLayer(type,x,y,w,h,fill,props={}){
  return {type,x,y,w,h,fill,...props};
}
const white="#ffffff",red="#ce1126";
const field=(ratio,layers)=>vectorDesign({ratio,layers:layers.map((l,i)=>({...l,id:"layer"+i}))});
const rect=(x,y,w,h,fill,name="Stripe")=>makeLayer("rectangle",x+w/2,y+h/2,w,h,fill,{name});
const disc=(x,y,d,fill)=>makeLayer("ellipse",x,y,d,d,fill,{name:"Disc"});
const device=(device,name,w,h,x=0,y=0)=>makeLayer("device",x+w/2,y+h/2,w,h,white,{device,name});
function stripes(ratio,colours,vertical=false,units=colours.map(()=>1)){
  const w=boardWidth(ratio),total=units.reduce((a,b)=>a+b,0);
  let p=0;
  return colours.map((fill,i)=>{
    const start=p/total;p+=units[i];
    return vertical?rect(w*start,0,w*units[i]/total,600,fill):rect(0,600*start,w,600*units[i]/total,fill);
  });
}
function cross(w,x,b,fill){
  return [rect(x-b/2,0,b,600,fill,"Vertical bar"),rect(0,300-b/2,w,b,fill,"Horizontal bar")];
}
function nordic(ratio,base,u,centre,bars){
  const w=boardWidth(ratio),s=600/u;
  return field(ratio,[rect(0,0,w,600,base,"Field"),...bars.flatMap(([n,c])=>cross(w,centre*s,n*s,c))]);
}
const triangle=(w,fill,points)=>makeLayer("path",w/2,300,w,600,fill,{name:"Triangle",rings:[points],closed:true});
const rows=[
  ["Germany",field("5:3",stripes("5:3",["#000000","#dd0000","#ffce00"]))],
  ["Italy",field("3:2",stripes("3:2",["#009246",white,"#ce2b37"],true))],
  ["Sweden",nordic("8:5","#005293",10,6,[[2,"#fecb00"]])],
  ["Poland",field("8:5",stripes("8:5",[white,"#dc143c"]))],
  ["Latvia",field("2:1",stripes("2:1",["#9d2235",white,"#9d2235"],false,[2,1,2]))],
  ["France",field("3:2",stripes("3:2",["#002654",white,red],true))],
  ["Norway",nordic("11:8","#ba0c2f",16,8,[[4,white],[2,"#00205b"]])],
  ["Finland",nordic("18:11",white,11,6.5,[[3,"#002f6c"]])],
  ["Japan",field("3:2",[rect(0,0,900,600,white,"Field"),disc(450,300,360,"#bc002d")])],
  ["Czechia",field("3:2",[...stripes("3:2",[white,"#d7141a"]),triangle(450,"#11457e",[[0,0],[100,50],[0,100]])])],
  ["Mexico",field("7:4",[...stripes("7:4",["#006847",white,"#ce1126"],true),device("mx","Coat of arms",340*15/14,340*15/14,320*15/14,110*15/14)])],
  ["Brazil",field("10:7",[rect(0,0,6000/7,600,"#009440","Field"),makeLayer("diamond",3000/7,300,3486/4.9,2226/4.9,"#ffcb00"),disc(3000/7,300,300,"#302681"),device("br-band","Order and progress",300,300,1950/7,150),device("br-stars","Constellation",300,300,1950/7,150)])],
  ["United Kingdom",field("2:1",[rect(0,0,1200,600,"#012169","Field"),device("gb-white","St Andrew",1200,600),device("gb-red","St Patrick",1200,600),...cross(1200,600,200,white),...cross(1200,600,120,"#c8102e")])],
  ["South Africa",field("3:2",[...stripes("3:2",["#e03c31","#001489"]),device("za","Pall",900,600)])],
  ["Bhutan",field("3:2",[rect(0,0,900,600,"#ffcd00","Field"),triangle(900,"#ff671f",[[0,100],[100,0],[100,100]]),device("bt","Thunder Dragon",900,600)])],
  ["Wales",field("5:3",[...stripes("5:3",[white,"#00b140"]),device("gb-wls","Red dragon",1000,600)])],
  ["Sri Lanka",field("2:1",[rect(0,0,1200,600,"#ffbe29","Field"),rect(56,56,156,488,"#00534e"),rect(212,56,156,488,"#eb7400"),rect(424,56,720,488,"#8d153a"),device("lk-lion","Lion",720,488,424,56),device("lk-leaves","Bo leaves",720,488,424,56)])],
  ["Kazakhstan",field("2:1",[rect(0,0,1200,600,"#00abc2","Field"),device("kz","Sun, eagle and ornament",1200,600)])],
  ["Turkmenistan",field("3:2",[rect(0,0,900,600,"#00843d","Field"),device("tm-moon","Crescent and stars",240,240,300),device("tm-carpet","Carpet motifs",180,600,100)])],
  ["Blank flag",field("3:2",[])]
];
export const templates=rows.map(([name,design])=>({name,design}));
export const starters=["Plain","Two stripes","Three stripes","Two bands","Three bands","Nordic cross","Quartered","Canton","Diagonal","Border","Chevron","Saltire"].map((name,i)=>{
  const a="#143e5a",b="#ecd597",c="#943341";
  const designs=[[rect(0,0,900,600,a,"Field")],...[[a,b],[a,b,c],[a,b],[a,b,c]].map((cs,j)=>stripes("3:2",cs,j>1)),
   [rect(0,0,900,600,a),...cross(900,325,120,b)],
   [rect(0,0,450,300,a),rect(450,0,450,300,b),rect(0,300,450,300,b),rect(450,300,450,300,a)],
   [rect(0,0,900,600,c),rect(0,0,450,300,a),makeLayer("star",225,150,180,180,b)],
   [rect(0,0,900,600,a),triangle(900,c,[[0,100],[100,0],[100,100]])],
   [rect(0,0,900,600,c),rect(45,45,810,510,b)],
   [...stripes("3:2",[a,b]),triangle(390,c,[[0,0],[100,50],[0,100]])],
   [rect(0,0,900,600,a),device("gb-white","Saltire",900,600)]];
  return {name,design:field("3:2",designs[i])};
});
