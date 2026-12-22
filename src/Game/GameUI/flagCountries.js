// Stable country keys correspond to the existing public/flags library.
const codes="AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET EU FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM UN US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW".split(" ");

const names=new Intl.DisplayNames(["en"],{type:"region"});
const aliases={GB:["UK","United Kingdom of Great Britain and Northern Ireland"],US:["USA","United States of America"],DE:["Germany","Deutschland"],LV:["Latvia","Latvija","Republic of Latvia"],FR:["France","French Republic"],CZ:["Czech Republic"],TR:["Turkey"],RU:["Russian Federation"]};
const former=[
 ["ussr","Soviet Union",["USSR","Union of Soviet Socialist Republics"]],["austria-hungary","Austria-Hungary",["Austro-Hungarian Empire"]],
 ["prussia","Prussia",["Kingdom of Prussia"]],["ottoman","Ottoman Empire",[]],["east-germany","East Germany",["GDR","German Democratic Republic"]],
 ["yugoslavia","Yugoslavia",[]],["czechoslovakia","Czechoslovakia",[]],["german-empire","German Empire",["Deutsches Reich"]]
];
export const countries=[...codes.map(c=>({key:"iso-"+c.toLowerCase(),name:names.of(c),aliases:aliases[c]||[],image:c.toLowerCase()})),
 {key:"gb-wls",name:"Wales",aliases:["Cymru"],image:"gb-wls"},
 ...former.map(([k,name,aliases])=>({key:"historical-"+k,name,aliases}))].sort((a,b)=>a.name.localeCompare(b.name,"en"));
export const ideologies=["absolutism","anarchism","communism","conservatism","fascism","liberalism","nationalism","social-democracy","socialism","religious","non-aligned"];
export const governments=["monarchy","constitutional-monarchy","republic","parliamentary-republic","presidential-republic","federation","one-party-state","military-junta","theocracy","confederation","empire","other"];
export const classifications=["fictional","alternate-history","historical","contemporary"];
export const uses=["national","civil","state","military","naval","governmental","regional","dynastic","institutional","other"];
export const label=s=>s==="contemporary"?"Present day":s.split("-").map(w=>w.charAt(0).toUpperCase()+w.slice(1)).join(" ");
export function countryKey(kind,name){
 const value=name.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu," ");
 return kind+"-"+value;
}
export function flagQuery(filters,page=0){
 const params=new URLSearchParams({limit:"12",v:"2",page:String(page)});
 for(const [k,v] of Object.entries(filters))if(v)params.set(k,String(v).trim());
 return "/v1/flags?"+params;
}
