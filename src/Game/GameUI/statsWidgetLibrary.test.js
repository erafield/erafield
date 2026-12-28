import test from "node:test";
import assert from "node:assert/strict";
import { normalizeStatSheetDefinition,defaultStatsLayout,serializeStatSheet,statSheetKeys,validateStatsLayout,reconcileStatsLayout,updateStatsWidget,STATS_SYSTEM_WIDGET } from "../../runtime/statIndexDefinitions.js";
import { addLibraryWidget,widgetLibraryEntries,libraryEntryBlocked } from "./statsWidgetLibrary.js";

const sections=normalizeStatSheetDefinition({sections:[{key:"e",label:"Economy",stats:[{key:"gdp",label:"GDP",kind:"currency",nativeMetric:"gdp"},{key:"industry",label:"Industry",kind:"number"}]},{key:"n",label:"National",stats:[{key:"stability",label:"Stability",kind:"index"}]}]}).sections;
test("library separates native definitions from existing readings and functional widgets",()=>{
 const base=defaultStatsLayout(sections),entries=widgetLibraryEntries(sections,base);
 assert.ok(entries.some(e=>e.type==="metric"&&e.id==="gdp"));
 assert.ok(!entries.some(e=>e.type==="native"&&e.id==="gdp"));
 assert.ok(!entries.some(e=>e.id==="treasuryCash"||e.id==="finances"));
 const added=addLibraryWidget(base,sections,{type:"metric",id:"gdp"},"n");
 assert.equal(added.sections,sections);
 assert.equal(added.layout.widgets.filter(w=>w.metricKey==="gdp").length,2);
 assert.throws(()=>addLibraryWidget(base,sections,{type:"native",id:"treasuryCash"},"e"));
});
test("history remains a singleton and round trips without new assessment keys",()=>{
 const base=defaultStatsLayout(sections);
 const history=addLibraryWidget(base,sections,{type:"system",id:STATS_SYSTEM_WIDGET},"n");
 const w=history.layout.widgets.at(-1);
 assert.equal(w.system,STATS_SYSTEM_WIDGET);
 assert.equal(w.appearance,"history");
 assert.deepEqual([w.w,w.h],[12,2]);
 assert.ok(!Object.hasOwn(w,"metricKey"));
 assert.deepEqual(serializeStatSheet({sections,layout:history.layout}).layout,history.layout);
 assert.deepEqual(reconcileStatsLayout(history.layout,sections),history.layout);
 assert.deepEqual(statSheetKeys({sections,layout:history.layout}),statSheetKeys({sections}));
 assert.throws(()=>addLibraryWidget(history.layout,sections,{type:"system",id:STATS_SYSTEM_WIDGET},"e"));
 for(const patch of [{w:5},{h:0},{appearance:"finances"},{system:"unknown"},{options:{}},{metricKey:"gdp"}])assert.throws(()=>updateStatsWidget(history.layout,sections,w.id,patch),/Stats layout/);
 assert.throws(()=>validateStatsLayout({version:1,widgets:[{...w,system:"__proto__"}]},sections));
 assert.deepEqual(reconcileStatsLayout(history.layout,sections.filter(s=>s.key!=="e")).widgets,history.layout.widgets.filter(w=>w.sectionKey!=="e"));
});
