import test from 'node:test';
import assert from 'node:assert/strict';
import {matchCreatorListing,readCreatorListings,updateListingFields} from './erafieldCreatorListingDetails.js';
const origin='http://127.0.0.1:4180',id='12345678-1234-4234-8234-123456789012',v='22345678-1234-4234-8234-123456789012',creator='32345678-1234-4234-8234-123456789012';
const row={scenarioId:id,versionId:v,creatorId:creator,creatorUsername:'Fixture',ordinal:2,title:'A world',description:'Original description',sha256:'a'.repeat(64),mediaType:'application/zip',packageBytes:100,firstPublishedAt:'2026-01-01T00:00:00.000Z',updatedAt:'2026-02-01T00:00:00.000Z',ratingCount:0,averageRating:null,weightedRating:3,verifiedDownloadAccounts:0,trendingDownloadAccounts:0,categories:['historical','modern-day'],tags:['cold-war','europe']};
const owned={scenarioId:id,versionId:v,ordinal:2,title:row.title,visibility:'published'};
test('update metadata requires exact published version, not a title or different version',()=>{
 assert.deepEqual(updateListingFields(owned,row),{title:row.title,description:row.description,categories:row.categories,tags:'cold-war, europe'});
 for(const wrong of [{...row,scenarioId:creator},{...row,versionId:creator},{...row,ordinal:3},{...row,title:'Other'},{...row,description:undefined}])assert.equal(updateListingFields(owned,wrong),null);
 assert.equal(matchCreatorListing([],owned),null);
});
test('creator details use existing validated public route without credentials',async()=>{
 let calls=0;
 const request=async r=>{calls++;assert.equal(r.url,origin+'/v1/workshop/creator?scenarioId='+id+'&versionId='+v);assert.equal(r.credentials,'omit');assert.equal(r.redirect,'error');return new Response(JSON.stringify({schemaVersion:1,scenarioId:id,versionId:v,creatorUsername:'Fixture',scenarioCount:1,ratingCount:0,scenarioDownloadSignals:0,items:[row]}),{status:200,headers:{'cache-control':'no-store','content-type':'application/json'}});};
 const rows=await readCreatorListings(owned,{origin,request});assert.deepEqual(rows,[row]);assert.equal(calls,1);
 assert.deepEqual(await readCreatorListings({...owned,visibility:'withdrawn'},{origin,request}),[]);
 assert.deepEqual(await readCreatorListings(owned,{origin:'https://other.invalid',request}),[]);assert.equal(calls,1);
 await assert.rejects(readCreatorListings(owned,{origin,request:async()=>new Response('{}',{headers:{'content-type':'application/json','cache-control':'no-store'}})}),/PUBLIC_CATALOGUE_INVALID/);
});

test('creator profile cap: bounded lookup only accepts the exact older version and creator',async()=>{
 const items=Array.from({length:24},(_,i)=>({...row,scenarioId:(i+100).toString().padStart(8,'0')+'-1234-4234-8234-123456789012',versionId:(i+200).toString().padStart(8,'0')+'-1234-4234-8234-123456789012'}));
 let calls=0;
 const request=async r=>{calls++;const u=new URL(r.url);let value;if(u.pathname.endsWith('/creator'))value={schemaVersion:1,scenarioId:id,versionId:v,creatorUsername:'Fixture',scenarioCount:25,ratingCount:0,scenarioDownloadSignals:0,items};else{assert.equal(u.searchParams.get('q'),row.title);assert.equal(u.searchParams.get('limit'),'50');value={schemaVersion:1,items:[row]};}return new Response(JSON.stringify(value),{status:200,headers:{'cache-control':'no-store','content-type':'application/json'}});};
 const found=await readCreatorListings(owned,{origin,request});assert.equal(calls,2);assert.equal(found.length,25);assert.deepEqual(matchCreatorListing(found,owned),row);
});
