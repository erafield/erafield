import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const esbuild=createRequire(path.join(process.argv[2]||root,'package.json'))('esbuild');
const entry=path.join(root,'scripts','erafield-team-beta.mjs');
const result=await esbuild.build({entryPoints:[entry],minifySyntax:true,write:false,bundle:true,platform:'node',format:'esm',plugins:[{
 name:'library-entrypoints',setup(build){
 build.onLoad({filter:/\.[cm]?js$/},args=>{
 if(args.path===entry)return;
 const src=fs.readFileSync(args.path,'utf8');
 if(!src.includes('process.argv'))return;
 // Bundling makes import.meta.url identical across modules. Disable dependency CLI entrypoints.
 return {contents:src.replaceAll('process.argv[1]','undefined'),loader:'js'};
 });
 }}]});
const text=result.outputFiles[0].text;
if((text.match(/process\.argv\.slice/g)||[]).length!==1||text.includes('Staging the web build'))throw Error('Unexpected additional command entrypoint');
fs.writeFileSync(path.join(root,'team-beta.mjs'),text,{flag:'wx'});
