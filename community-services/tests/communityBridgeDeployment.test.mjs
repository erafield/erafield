import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {parseProductionDeployment} from '../deploy/productionDeploymentConfig.mjs';
import {actionInput,actionProjection,mutation} from '../api/workshopLifecycleContract.mjs';
import {randomUUID} from 'node:crypto';

const base={
 schema:'erafield-production-deployment/12',mode:'community-full',origin:'https://api.erafield.net',
 authProviders:['email','google','discord'],accountManagement:true,staffModeration:false,
 savedScenarios:true,socialOnboarding:true,ordinaryWorkshop:true,portableSaves:true,flagPublishing:true,
 publishableKey:'sb_publishable_fixture',admission:null,
 storage:{publicRoot:path.resolve('synthetic-public'),privateRoot:path.resolve('synthetic-private'),
  publicMaxBytes:100000,privateMaxBytes:100000,maxObjects:10}
};
test('only an explicit /13 profile adds the separate Community login',()=>{
 const next={...base,schema:'erafield-production-deployment/13',communityAdministration:true};
 const rollout=parseProductionDeployment(next),old=parseProductionDeployment(base);
 assert.equal(rollout.communityAdministration,true);
 assert.deepEqual(rollout.roles,[...old.roles,'community']);
 assert.equal(old.communityAdministration,undefined);
 for(const patch of [{schema:base.schema},{mode:'accounts'},{staffModeration:true},{flagPublishing:false},
  {portableSaves:false},{accountManagement:false},{socialOnboarding:false},{communityAdministration:false},
  {password:'no'},{ordinaryWorkshop:false}])assert.throws(()=>parseProductionDeployment({...next,...patch}));
});
test('renderer commands cannot inject authority, evidence or staff data into a legal request',()=>{
 const wrap=payload=>actionInput({operation:'community',payload});
 const command={operation:'reviewAppeal',requestId:randomUUID(),appealId:randomUUID(),outcome:'restore',reason:'Rechecked rights'};
 assert.ok(mutation(wrap(command)));
 for(const patch of [{actor:randomUUID()},{role:'administrator'},{restoreEvidence:{}},{aal2:true},{attestation:{}},
  {reason:' '},{operation:'prepareRestore'},{outcome:'delete'},{requestId:null}])assert.throws(()=>wrap({...command,...patch}));
 assert.throws(()=>wrap({operation:'indicators',flagIds:[randomUUID()],accountIds:[randomUUID()]}));
 assert.throws(()=>actionProjection({items:[{displayed:['closed_beta_tester'],staffRole:'administrator',accountId:randomUUID()}]},
  wrap({operation:'indicators',accountIds:[randomUUID()]})));
 assert.throws(()=>actionProjection({items:[{reporterId:randomUUID()}]},wrap({operation:'audit'})));
});
