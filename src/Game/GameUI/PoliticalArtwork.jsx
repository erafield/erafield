/*! erafield | Original parliamentary engravings and icons. AGPL-3.0-or-later */
import React, {memo} from "react";
import { chooseArchitecture } from "../../runtime/politicalArchitecture.js";
import "./politicalArtwork.css";

const paths={
government:'M3 21H21 M5 18H19 M6 16V10 M10 16V10 M14 16V10 M18 16V10 M2 8L12 3 22 8Z',
parliament:'M2 19V16A10 10 0 0 1 22 16V19H18V16A6 6 0 0 0 6 16V19Z M12 6V10 M5 9L8 12 M19 9L16 12 M2 15H6 M18 15H22 M10 18H14V21H10Z',
parties:'M5 22V3M5 4Q9 1 14 4T21 4V15Q17 17 13 15T5 15',
society:'M8.8 7.5a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0-6.4 0 M6 20v-1a6 6 0 0 1 12 0v1 M18 6q5 3 0 6M20 14q3 1 3 5 M6 6q-5 3 0 6M4 14q-3 1-3 5',
elections:'M4 14L2 17V21H22V17L20 14 M7 14H17 M6 8L13 1L21 8L15 14H12Z M11 8L13 10L16 6',
history:'M12 6C9 4 5 4 2 5V19C5 18 9 18 12 20C15 18 19 18 22 19V5C19 4 15 4 12 6V20 M6 9H9 M6 12H9 M15 9H18 M15 12H18',
person:'M8 7a4 4 0 1 0 8 0a4 4 0 1 0-8 0 M4 21a8 7 0 0 1 16 0Z',
calendar:'M3 5H21V21H3Z M3 10H21 M8 3V7 M16 3V7 M7 14H9 M12 14H14 M7 17H9',
arrow:'M3 12H21 M14 5L21 12L14 19',
down:'M6 9L12 15L18 9',
scales:'M2 7H22M12 3V21M7 21H17M5 7L1 15Q5 20 9 15Z M19 7L15 15Q19 20 23 15Z',
shield:'M12 2L21 6V12Q21 18 12 22Q3 18 3 12V6Z M8 11L11 14L16 9',
factory:'M3 21V10L10 14V9L16 13L17 4H20L21 21Z M7 17V18 M11 17V18 M15 17V18',
home:'M2 11L12 3 22 11 M5 9V21H19V9 M10 21V14H14V21',
leaf:'M3 21L15 9M6 18C2 4 13 6 21 3C21 14 19 22 6 18Z',
scroll:'M5 5Q5 2 8 2H21Q18 2 18 5V19Q18 22 15 22H4Q7 22 7 19V15H18 M8 2V12H2V5Q2 2 5 2 M11 7H15M11 10H15',
star:'M12 2L15 9L22 10L17 15L18 22L12 18L6 22L7 15L2 10L9 9Z',
brief:'M3 7H21V20H3Z M8 7V4H16V7 M3 11Q12 16 21 11 M12 12V15',
coin:'M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0 M15 7H11a2.5 2.5 0 0 0 0 5H13a2.5 2.5 0 0 1 0 5H9 M12 5V7M12 17V19',
people:'M2 21H22M5 21V12L12 6L19 12V21 M12 6V1H19V5H12 M10 21V15H14V21'
};

export function Emblem({name}){
  return <svg viewBox="0 0 24 24" aria-hidden="true" className="ef-pw-emblem">
    <path d={paths[name]||paths.government} stroke="currentColor" fill="none" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>;
}
const dim="#96794b", gold="#efbd6c", ink="#101d28", accent="#262c2b";
function engraving(){
  const nodes=[];
  let offset="";
  const g=(x,y)=>{offset="translate("+x+" "+y+")";};
  const end=()=>{offset="";};
  const pathD=(d,c=gold,f="none",b=1)=>nodes.push(<path key={nodes.length} transform={offset||undefined} d={d} stroke={c} fill={f} strokeWidth={b} strokeLinecap="round" strokeLinejoin="round"/>);
  const rec=(x,y,width,height,fill,rx=0,stroke="none")=>nodes.push(<rect key={nodes.length} transform={offset||undefined} {...{x,y,width,height,fill,rx,stroke}}/>);
  const dot=(cx,cy,r,fill,stroke="none",strokeWidth=1)=>nodes.push(<circle key={nodes.length} transform={offset||undefined} {...{cx,cy,r,fill,stroke,strokeWidth}}/>);
  const line=(x,y,u,v,c,b=1)=>pathD("M"+x+" "+y+"L"+u+" "+v,c,"none",b);
  const diamond=(x,y,r,c)=>pathD("M"+x+" "+(y-r)+"l"+r+" "+r+" -"+r+" "+r+" -"+r+" -"+r+"Z","none",c);
  return {nodes,g,end,pathD,rec,dot,line,diamond};
}
export function BallotArt(){
  const {nodes,pathD,line}=engraving();
  const p=(d,f='none',b=1.2,c=gold)=>pathD(d,c,f,b);
  for(let i=0;i<27;i++){let a=Math.PI*(.18+i/40);line(75+Math.cos(a)*57,72-Math.sin(a)*57,75+Math.cos(a)*(i%2?66:72),72-Math.sin(a)*(i%2?66:72),dim,.85)}
  p('M14 69L42 48H126L139 69V112H14Z',ink);
  p('M14 69H139V75H14Z',dim);p('M23 76V112H130V76 M25 108H128 M47 59H114');
  p('M57 59L40 18L96 0L114 53L96 59Z',ink);p('M64 59L47 22L92 7L108 54L93 59Z',accent,.65);
  p('M67 36L77 42L88 20','none',2.4);p('M61 59H111 M60 85H94V101H60Z');
  p('M66 90H88M66 95H84','none',.7);
  for(let j=0;j<6;j++){line(29+j*4,80,29+j*4,104,dim,.7);line(105+j*4,80,105+j*4,104,dim,.7)}
  return <svg viewBox="0 -2 150 116" className="ef-pw-ballot" aria-hidden="true">{nodes}</svg>;
}

function drawShape({tag,attrs,children},index){
  const props={key:index};
  for(const [k,v] of Object.entries(attrs))props[k.replace(/-([a-z])/g,(_,letter)=>letter.toUpperCase())]=v;
  return React.createElement(tag,props,children.length?children.map(drawShape):null);
}

export const AssemblyArt=memo(function AssemblyArt({override,profile,code,name,date,capital,flag}) {
  const {id,drawing,year}=chooseArchitecture({override,profile,code,name,date,capital});
  if(drawing)return <svg className="ef-pw-art" viewBox={drawing.viewBox} aria-hidden="true">{drawShape(drawing.root,0)}</svg>;
  return <Elevation {...{id,year,flag}}/>;
});

const Elevation=memo(function Elevation({id,year,flag}){
  const warm=["sejm","saeima","orszaghaz","durbar","divan","court","imperial","sanctuary","palazzo","gathering"].includes(id);
  const {nodes,pathD,rec,dot,line,diamond,g,end}=engraving();
  const flagAt=(x,y)=>{
    if(flag)nodes.push(<image key={nodes.length} x={x} y={y} href={flag} width="22" height="13" preserveAspectRatio="none"/>);
    else pathD("M"+x+" "+y+"q8 -3 20 1v10q-12 -4 -20 -1Z",dim,gold);
  };
  // Hand-drawn elevations in the country's masthead.

  const c=warm?"#c29886":"#92b4c3",stone=warm?"#473c3e":"#2f495a",dk=warm?"#2a2a32":"#1c3446";
  const p=(d,f='none',b=.85,cc=c)=>pathD(d,cc,f,b);
  dot(149,100,77,warm?'#362f32':'#223949');dot(149,100,70,'none',c,.6);dot(149,100,65,'none',c,.35);
  for(let i=0;i<41;i++){let a=Math.PI/40*i;line(149+80*Math.cos(a),100-80*Math.sin(a),149+(i%2?84:90)*Math.cos(a),100-(i%2?84:90)*Math.sin(a),dim,.7)}
  for(const [x,y,w] of [[11,62,47],[27,58,18],[36,54,23],[188,39,39],[195,35,22],[217,43,33],[62,29,30],[52,33,19],[15,84,38]])line(x,y,x+w,y,c,.65);
  p('M2 116V100H16V93H22V97H35V89H43V93H48V78H61V88H78V94H218V71H227V66H233V74H245V60H253V123H2',dk,.45);
  if(id==='rada'){
    p('M45 121V84H239V121Z',dk);p('M42 84V80H241V84Z',stone);
    for(let i=0;i<21;i++){let x=50+i*9;p('M'+x+' 89v24h4V89Z',ink,.55)}
    p('M99 62Q101 38 142 36Q183 38 185 62Z',stone,1.25);
    for(let i=0;i<11;i++){let a=i*7.6-38;p('M142 36q'+(a*.89)+' 3 '+a+' 26','none',.7)}
    p('M105 50H179 M102 55H182 M112 45H172 M120 41H164','none',.6);
    p("M138 36V33H146V36Z M142 33V6",dk); flagAt(143,7);
    p('M95 60H189V64H95Z M99 64V74H185V64Z',dk);
    for(let i=0;i<16;i++)line(102+i*5.25,65,102+i*5.25,72,c,1.75);
    p('M83 112V76H201V112Z',dk);p('M79 73H205V78H79Z',stone);p('M83 78H201V85H83Z',dk);
    for(let i=0;i<6;i++){let x=89+19.5*i;rec(x,90,8,21,ink,0,c);line(x+4,90,x+4,110,c,.6);line(x,98,x+8,98,c,.6)}
    for(let i=0;i<7;i++){g(83+19.5*i,85);p('M-3 0H3L2 3L3 26H-3L-2 3Z',stone);line(-1,4,-1,25,c,.7);end()}
    p('M77 112H207L216 122H68Z',stone);for(let i=0;i<3;i++)line(76-i*3,114+2.6*i,208+i*3,114+2.6*i,c,.6);
    diamond(142,81,3,gold);line(100,81,135,81,dim,.7);line(148,81,182,81,dim,.7)
  }else if(id==='sejm'){
    p('M38 115V77H208V115Z',dk);
    for(let i=0;i<13;i++){let x=46+i*10;rec(x,81,5,21,ink,0,c)}
    p('M31 77V74H194V77Z M48 74V66H82L114 61V74Z',stone);
    p("M137 44V5",dk); flagAt(138,6);
    p('M75 60Q155 25 236 63L229 118H79Z',stone,1.2);p('M81 58Q155 17 230 60Q155 29 81 58Z',dk);
    p('M72 60Q155 24 239 63V68Q155 32 72 65Z',stone);
    p('M75 66Q155 33 236 69V77Q155 44 75 74Z',dk);
    for(let i=0;i<=31;i++){let t=i/31,x=78+t*155,y=65-61*t*(1-t)+3*t;line(x,y+1,x,y+7,c,1.3)}
    p('M78 77Q155 47 233 80V115H78Z',dk);
    for(let i=0;i<=15;i++){let t=i/15,x=80+t*151,y=76-59*t*(1-t)+3*t;rec(x,y,4.7,111-y,stone,0,c);line(x+1.6,y+1,x+1.6,109,c,.6);if(i!==15)line(x+5,y+15,x+10,y+15,c,.8)}
    p('M73 105H245V109H73Z M78 109H242V121H78Z',dk);for(let i=0;i<17;i++)line(82+i*9.5,109,82+i*9.5,121,c,1.2);
    p('M108 121V100H201V121Z M104 100L116 95H194L205 100Z',stone);
    for(let i=0;i<8;i++){rec(114+i*10.6,105,6,16,ink,0,c)}
  }else elevation({id,year,p,rec,line,dot,g,end,c,dk,stone,flagAt});
  for(const [x,y,r] of [[18,113,11],[26,101,9],[39,110,15],[53,96,10],[55,115,13],[66,108,8],[237,113,12],[245,96,12],[251,116,17]]){
    dot(x,y,r,ink,c,.6);pathD('M'+x+' 122V'+(y-r*.48)+'m0 '+r*.86+'l'+(-r*.53)+' -'+r*.63+'m'+r*.53+' '+r*.7+'l'+r*.56+' -'+r*.83,c,'none',.68)
  }
  return <svg className="ef-pw-art" viewBox="0 0 250 121" aria-hidden="true">{nodes}</svg>;
});

// Elevations share a baseline at 121 and a vanishing point behind the main entrance.
function elevation({id,year,p,rec,line,dot,g,end,c,dk,stone,flagAt}){
  const at=(x,y,draw)=>{g(x,y);draw();end();};
  const block=(x,y,w,h,fill=dk)=>rec(x,y,w,h,fill,0,c);
  const windows=(x,y,n,step=12,h=13,w=5)=>{
    for(let i=0;i<n;i++)at(x+step*i,y,()=>{
      block(0,0,w,h,ink);line(0,h*.4,w,h*.4,c,.65);line(w/2,0,w/2,h,c,.55);
    });
  };
  const facade=(x,y,w,n)=>{
    block(x,y,w,124-y);block(x-2,y-3,w+4,4,stone);
    const step=w/n;
    for(let top=y+7;top<113;top+=21)windows(x+step*.26,top,n,step,14,step*.48);
    line(x,y+24,x+w,y+24,c,.6);
  };
  const portico=(x,y,w,h,n)=>{
    block(x,y,w,h);
    for(let i=0;i<n;i++)at(x+3+i*(w-6)/(n-1),y,()=>{
      block(-1.7,1,3.4,h-1,stone);line(-3,3,3,3,c,2);line(-3,h-2,3,h-2,c,2);
    });
    at(x,y,()=>{
      block(-3,-6,w+6,6,stone);
      p("M-4 -6L"+w/2+" -21L"+(w+4)+" -6Z",dk);
      p("M4 -8L"+w/2+" -18L"+(w-4)+" -8Z",stone,.75);
      dot(w/2,-12,2,gold);
      for(let j=0;j<4;j++)block(-j*2,h+j*2,w+j*4,2,stone);
    });
  };
  const spire=(x,y,w,h)=>at(x,y,()=>{
    p("M-"+w+" 0L0 -"+h+"L"+w+" 0Z",stone);line(0,-h-4,0,0,c,.7);dot(0,-h-4,1,gold);
  });
  const dome=(x,y,r)=>at(x,y,()=>{
    p("M-"+r+" 0Q-"+r+" -"+r+" 0 -"+r+"Q"+r+" -"+r+" "+r+" 0Z",stone);
    for(let i=-3;i<=3;i++)p("M0 -"+r+"Q"+i*r/3+" -"+r+" "+i*r/4+" 0","none",.7);
    block(-r-1,-1,2*r+2,4,dk);line(0,-r,0,-r-6,c,1.3);
  });
  const clock=(x,y)=>{dot(x,y,7,ink,c);dot(x,y,5.5,"none",c,.6);line(x,y,x+3,y-3,gold);line(x,y,x-4,y-2,gold);};
  const mast=(x,y)=>{line(x,y+25,x,y,c);flagAt(x+1,y+1);};
  switch(id){
    case "reichstag":
      facade(43,70,194,16);
      for(const x of [44,207]){
        facade(x,49,28,3);block(x-2,44,32,5,stone);
        at(x,44,()=>p("M0 0L6 -10H22L28 0Z",stone));mast(x+12,12);
      }
      if(year!=null&&year<1933){
        p("M108 59L116 27L128 21H152L164 27L172 59Z",stone);
        for(let i=0;i<7;i++)line(116+i*8,27,108+i*10.67,59,c,.8);
        p("M131 21L135 14H145L149 21 M140 14V8");dot(140,7,2,gold);
      }else{
        p("M104 60Q107 22 140 22Q173 22 176 60Z",dk);
        for(let i=0;i<7;i++){const a=14+Math.sqrt(i)*8;line(140-a,25+i*4.6,140+a,25+i*4.6,c,.7)}
        p("M119 28L140 57L161 28M114 59Q114 25 140 22Q166 25 166 59");
      }
      portico(89,75,102,39,6);break;
    case "westminster":
      facade(42,72,187,19);facade(56,44,35,3);
      for(const x of [56,67,80,91])spire(x,44,3,17);
      for(let i=0;i<10;i++)spire(96+i*10,71,2.4,8+i%2*4);
      spire(136,70,8,37);facade(192,35,24,2);
      for(let i=0;i<5;i++)line(194+i*5,54,194+i*5,121,c,.75);
      block(191,35,26,19,stone);clock(204,44);block(194,28,20,7);
      spire(204,28,10,23);spire(192,35,2,10);spire(216,35,2,10);mast(73,18);break;
    case "capitol":
      facade(33,81,210,21);facade(109,49,62,7);
      dome(140,47,28);block(136,12,8,7,stone);
      p("M140 1L137 10H143Z",gold);dot(140,2,1.3,gold);
      for(let i=0;i<3;i++)line(112-i,48+i*3,168+i,48+i*3,c,1.5);
      portico(95,83,90,30,8);portico(38,93,43,22,6);portico(199,93,43,22,6);break;
    case "saeima":
      p("M32 46L57 29H213L239 46Z",stone);block(35,47,201,77);
      for(let i=0;i<18;i++)line(36,50+4*i,235,50+4*i,c,.4);
      block(31,43,209,5,stone);block(32,75,207,3);
      for(const x of [46,65,84,103,162,181,200,219]){
        at(x,56,()=>p("M-2 17V0Q4 -9 10 0V17Z",dk));windows(x,56,1,0,15,8);windows(x,88,1,0,19,8);
      }
      block(119,49,34,72);p("M124 121V94A12 12 0 0 1 148 94V121Z",ink);
      block(124,52,24,20,stone);p("M129 73L135 57L142 73Z",dk);dot(135,56,2,gold);
      line(136,91,136,121,c);mast(136,6);break;
    case "bourbon":
      facade(44,68,192,15);portico(65,65,150,45,12);mast(140,19);
      for(const x of [50,227]){block(x-5,102,10,19,stone);dot(x,92,2,gold);at(x,94,()=>p("M0 0L-4 8H5Z",stone))}
      break;
    case "diet":
      facade(38,77,204,17);facade(110,44,60,6);
      for(let j=0;j<7;j++)block(111+j*3,42-j*4,58-j*6,4,stone);
      block(134,11,12,6);block(106,63,68,8,stone);
      for(let i=0;i<5;i++)block(112+13*i,72,5,41,stone);
      for(let i=0;i<4;i++)block(107-i*2,113+i*2,66+i*4,2);
      for(const x of [42,207])facade(x,67,31,3);
      break;
    case "centre-block":
      facade(34,75,209,19);
      for(const x of [61,95,183,216]){facade(x-10,63,20,2);spire(x,62,12,20)}
      facade(125,40,30,3);spire(140,37,16,30);block(124,36,32,18,stone);clock(140,45);
      for(const x of [124,156]){block(x-1,36,3,85);spire(x,36,3,13)}
      p("M130 121V99L140 87L150 99V121Z",ink);break;
    case "orszaghaz":
      facade(36,85,208,20);facade(112,60,56,6);dome(140,57,26);spire(140,32,4,18);
      for(const [x,h] of [[48,19],[76,28],[108,45],[172,45],[204,28],[232,19]]){
        facade(x-6,70,12,1);spire(x,69,7,h);
      }
      for(let i=0;i<15;i++)spire(42+i*14,81,2,12);
      p("M119 121V85L140 65L161 85V121Z",stone);windows(125,89,3,11,32,7);break;
    case "forum":
      portico(49,62,178,50,10);break;
    case "fortress":
      facade(50,74,176,10);
      for(const x of [52,120,190]){const y=x===120?37:58;facade(x,y,33,3);spire(x+16,y-3,19,28)}
      p("M125 121V95Q136 75 147 95V121Z",ink);break;
    case "guildhall":
      facade(56,65,169,13);p("M53 62L79 33H201L228 62Z",stone);
      for(let i=0;i<6;i++)spire(68+i*29,62,9,13);
      facade(117,53,44,3);spire(139,51,25,33);clock(139,64);break;
    case "palazzo":
      facade(43,53,192,12);block(38,48,202,5,stone);
      for(let j=0;j<11;j++)at(51+16*j,121,()=>p("M0 0V-22A6 6 0 0 1 12 -22V0Z",ink));
      facade(172,29,32,3);mast(188,3);break;
    case "imperial":
      facade(42,60,190,17);dome(137,52,28);portico(99,76,76,38,7);
      for(const x of [61,213]){facade(x-18,57,36,3);dome(x,52,17)}break;
    case "divan":
    case "durbar":
      facade(53,76,172,13);dome(140,65,id==="divan"?36:27);
      for(const x of [70,210]){facade(x-8,53,16,2);if(id==="divan")spire(x,52,9,37);else dome(x,50,14)}
      for(let i=0;i<5;i++)at(91+i*23,121,()=>p("M0 0V-30Q0 -38 8 -43Q16 -38 16 -30V0Z",ink));
      if(id==="durbar")for(const x of [103,177])dome(x,74,12);
      break;
    case "court":
      facade(56,76,166,10);facade(93,49,94,8);
      p("M24 60Q73 79 116 48H164Q207 79 256 60L235 81H45Z",stone);
      p("M65 36Q108 48 122 22H158Q172 48 215 36L191 55H89Z",stone);
      for(let i=0;i<11;i++)line(58+i*16,81,58+i*16,121,c,3);
      block(36,111,205,5,stone);break;
    case "monument":
      facade(39,70,200,15);facade(81,51,116,8);facade(112,32,54,4);spire(139,31,6,21);dot(139,7,3,gold);
      for(let j=0;j<10;j++)block(79+j*13,63,4,58,stone);
      break;
    case "glass":
      p("M45 121V63L220 32V121Z",dk);for(let i=0;i<18;i++)line(46+10*i,63-i*1.76,46+10*i,121,c);
      for(let i=0;i<6;i++)line(45,64+i*10,220,34+i*15,c);
      block(54,89,169,5,stone);break;
    case "modern":
      facade(54,60,165,14);block(41,50,191,9,stone);mast(141,23);
      for(let j=0;j<13;j++)block(61+j*12.7,60,3,61,stone);
      block(85,94,110,5,stone);break;
    case "gathering":
      for(const [x,y] of [[53,87],[192,87],[99,68]]){
        at(x,y,()=>{block(0,0,73,55);p("M-7 0L36 -37L80 0Z",stone);for(let j=0;j<10;j++)line(36,-37,j*8,0,c,.65);block(27,14,18,39,ink)});
      }break;
    case "command":
      block(46,86,185,36);facade(91,59,96,7);mast(139,25);
      for(const x of [50,205]){block(x,60,20,61);block(x-3,51,26,14,stone);windows(x,54,2,10,8)}
      block(113,90,52,32,ink);break;
    case "sanctuary":
      facade(64,78,143,10);dome(136,72,31);spire(136,41,4,17);
      for(const x of [78,194]){facade(x-10,50,20,2);spire(x,49,11,35)}
      portico(110,88,52,26,4);break;
    case "residence":
      p("M64 63L82 39H201L217 63Z",stone);facade(68,66,144,10);portico(119,89,39,24,4);mast(99,15);break;
    case "provisional":
      facade(65,72,142,11);mast(114,44);mast(145,44);
      p("M57 92L136 111L218 92V85L136 102L57 85Z",stone);break;
    default:
      facade(49,73,179,16);portico(90,65,94,46,8);mast(137,19);
  }
}
