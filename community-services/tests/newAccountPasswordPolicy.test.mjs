import test from 'node:test';
import assert from 'node:assert/strict';
import {validNewAccountPassword as valid} from '../client/newAccountPasswordPolicy.mjs';
test('each required ASCII character group, length and NUL/type guard',()=>{
 for(const v of ['Abcdef1!','1!Abcdef','Abcde1!ā','Abcdef1! with spaces'])assert.equal(valid(v),true);
 for(const v of ['abcdef1!','ABCDEF1!','Abcdefg!','Abcdef12','Abcd1!','Abcdef1ā','Abcdef1😀','Abcdef1 ','Abcdef1\0!',null,undefined,123,{},'Abcdef1!\uD800'])assert.equal(valid(v),false);
});
test('every documented symbol qualifies; Unicode does not substitute for ASCII groups',()=>{
 for(const s of "!@#$%^&*()_+-=[]{};'\\:\"|<>?,./`~")assert.equal(valid('Abcdef1'+s),true);
 for(const s of ['€','—','§','£','ā','Ā','９','😀'])assert.equal(valid('Abcdef1'+s),false);
});
test('72-byte boundary and 8-codepoint floor; no normalization or truncation',()=>{
 assert.equal(valid('Ab1!'+'x'.repeat(68)),true);
 assert.equal(valid('Ab1!'+'x'.repeat(69)),false);
 assert.equal(valid('Ab1!'+'ā'.repeat(34)),true);
 assert.equal(valid('Ab1!'+'ā'.repeat(35)),false);
 assert.equal(valid('Ab1!'+'😀'.repeat(17)),true);
 assert.equal(valid('Ab1!'+'😀'.repeat(18)),false);
 assert.equal(valid('Ab1!😀'),false);
});
