// Narrow PMTiles v3 envelope check, shared by local and embedded inspectors.
// Does not traverse directories, decompress tiles or prove map coverage.
export function validPmtilesHeader(header,size){
 if(!Buffer.isBuffer(header)||header.length!==127||header.subarray(0,7).toString('ascii')!=='PMTiles'||header[7]!==3||typeof size!=='bigint'||size<127n)return false;
 const ranges=[8,24,40,56].map(i=>[header.readBigUInt64LE(i),header.readBigUInt64LE(i+8)]);
 if(ranges[0][1]===0n||ranges[3][1]===0n)return false;
 let end=127n;
 for(const [offset,length] of ranges){
  if(length===0n){if(offset>size)return false;continue;}
  if(offset<end||offset+length>size)return false;
  end=offset+length;
 }
 return true;
}
