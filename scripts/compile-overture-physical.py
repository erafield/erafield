"""erafield physical-only PMTiles candidate compiler. No scenario data is read.
Pinned upstream inspection tiles are an intermediate source, not a production source-geometry compiler.
MVT command streams are copied unchanged; classification, property stripping and LOD culling only.
"""
from pathlib import Path
import sys,os,json,gzip,hashlib,collections,math,concurrent.futures,shutil,tempfile,argparse,re
Q=Path(__file__).parent
sys.path.insert(0,str(Q/'python-deps'))
from mapbox_vector_tile.Mapbox import vector_tile_pb2 as pbf
from pmtiles.reader import Reader,MmapSource,all_tiles
from pmtiles.tile import Entry,Compression,TileType,serialize_header,serialize_directory,zxy_to_tileid,tileid_to_zxy
from pmtiles.writer import optimize_directories
LAND_COVER={'forest','grass','shrub','barren','snow','wetland','moss','mangrove','lichen','tundra'}
WATER_POLYGON={'lake','reservoir','river','water'}
LAYERS=('land','ocean','inland_water','river','land_cover')
def sha_file(f):
    with open(f,'rb') as r:return hashlib.file_digest(r,'sha256').hexdigest()
def measure(seq,extent,poly):
    # MVT screen-space area or line length, preserving features crossing tile edges.
    x=y=sx=sy=0;area=length=0;idx=0;edge=False
    while idx<len(seq):
        cmd=seq[idx];idx+=1;op=cmd&7;count=cmd>>3
        if not count:raise ValueError('zero MVT count')
        if op==7:
            if count!=1:raise ValueError('invalid ClosePath')
            area+=x*sy-sx*y
            continue
        if op not in (1,2):raise ValueError('bad MVT command')
        for _ in range(count):
            dx=seq[idx];dy=seq[idx+1];idx+=2
            nx=x+((dx>>1)^-(dx&1));ny=y+((dy>>1)^-(dy&1))
            if op==1:sx,sy=nx,ny
            elif poly:area+=x*ny-nx*y
            else:length+=math.hypot(nx-x,ny-y)
            x,y=nx,ny
            edge=edge or x<=0 or x>=extent or y<=0 or y>=extent
    scale=512/extent
    return (abs(area)*.5*scale*scale if poly else length*scale),edge
def process_tile(item):
    (z,x,y),data=item
    source=pbf.tile();source.ParseFromString(gzip.decompress(data))
    result=pbf.tile();out={};look={};counts=collections.Counter()
    def output(name,extent,kind,feature):
        if name not in out:
            layer=result.layers.add();layer.name=name;layer.version=2;layer.extent=extent
            out[name]=layer;look[name]={}
        layer=out[name];assert layer.extent==extent
        f=layer.features.add();f.type=feature.type;f.geometry.extend(feature.geometry)
        if kind is not None:
            if not layer.keys:layer.keys.append('kind')
            index=look[name].get(kind)
            if index is None:
                index=len(layer.values);layer.values.add().string_value=kind;look[name][kind]=index
            f.tags.extend((0,index))
        counts[name]+=1
    for layer in source.layers:
        if layer.name not in ('land','water','land_cover'):continue
        extent=layer.extent
        keys={i:k for i,k in enumerate(layer.keys) if k in ('subtype','class')}
        vals=[v.string_value if v.HasField('string_value') else None for v in layer.values]
        for f in layer.features:
            counts['input_'+layer.name]+=1
            if f.type not in (2,3):continue
            props={}
            tags=f.tags
            for i in range(0,len(tags),2):
                k=keys.get(tags[i])
                if k:
                    props[k]=vals[tags[i+1]]
                    if len(props)==2:break
            sub=props.get('subtype');cls=props.get('class')
            if layer.name=='land':
                # Untagged polygon pieces are the low-zoom inspection representation of the land surface.
                # Named island/archipelago polygons and glaciers are not additional land masks.
                if f.type==3 and ((not sub and not cls) or (sub=='land' and cls=='land')):
                    output('land',extent,None,f)
            elif layer.name=='water':
                if sub=='ocean' and f.type==3:output('ocean',extent,None,f)
                elif f.type==3 and sub in WATER_POLYGON and cls not in ('dock','wastewater','fairway','water_storage','basin'):
                    size,edge=measure(f.geometry,extent,True)
                    if size>= (1 if z>=7 else 3) or (edge and size>=.25):
                        output('inland_water',extent,sub,f)
                elif f.type==2 and sub=='river' and cls=='river' and z>=6:
                    size,edge=measure(f.geometry,extent,False)
                    if size>=4 or (edge and size>=1):output('river',extent,None,f)
            elif f.type==3 and sub in LAND_COVER:
                output('land_cover',extent,sub,f)
    # No empty source tiles are synthesized; empty transformed tiles remain absent.
    if not result.layers:return (z,x,y),None,dict(counts),0
    assert result.IsInitialized()
    b=result.SerializeToString(deterministic=True)
    return (z,x,y),gzip.compress(b,compresslevel=5,mtime=0),dict(counts),len(b)
def pack(source_path,out_path,maxzoom,workers,source_sha256):
    assert re.fullmatch(r'[0-9a-f]{64}',source_sha256)
    assert sha_file(source_path)==source_sha256,'source pin mismatch'
    assert not out_path.exists()
    partial=out_path.with_suffix('.partial')
    assert not partial.exists()
    totals=collections.Counter();zooms=collections.Counter();entries=[];hashes={};offset=0;raw_total=0;max_tile=0;max_raw=0;addressed=0
    with source_path.open('rb') as sf:
        src=MmapSource(sf);reader=Reader(src);h=reader.header()
        assert h['tile_type']==TileType.MVT and h['tile_compression']==Compression.GZIP
        assert h['max_zoom']>=maxzoom
        # A named scratch file makes partial data durable on failure; never expose it as an accepted archive.
        spool=out_path.with_suffix('.tile-spool')
        assert not spool.exists()
        with spool.open('x+b') as data,concurrent.futures.ProcessPoolExecutor(max_workers=workers) as pool:
            def batches():
                batch=[];size=0
                for zxy,tile in all_tiles(src):
                    if zxy[0]>maxzoom:break
                    batch.append((zxy,tile));size+=len(tile)
                    if len(batch)>=128 or size>=32*1024*1024:
                        yield batch;batch=[];size=0
                if batch:yield batch
            seen=0
            for batch in batches():
                for (z,x,y),blob,counts,raw in pool.map(process_tile,batch,chunksize=4):
                    seen+=1;totals.update(counts);zooms[z]+=1
                    if not blob:continue
                    tileid=zxy_to_tileid(z,x,y);assert not entries or tileid>entries[-1].tile_id
                    digest=hashlib.sha256(blob).digest();stored=hashes.get(digest)
                    if stored is None:
                        stored=(offset,len(blob));data.write(blob);hashes[digest]=stored;offset+=len(blob)
                    assert stored[1]==len(blob)
                    if entries and entries[-1].tile_id+entries[-1].run_length==tileid and entries[-1].offset==stored[0]:
                        entries[-1].run_length+=1
                    else:entries.append(Entry(tileid,stored[0],stored[1],1))
                    addressed+=1;raw_total+=raw;max_tile=max(max_tile,len(blob));max_raw=max(max_raw,raw)
                if seen%1024<len(batch):print('processed',seen,'output bytes',offset,flush=True)
            assert entries and max(zooms)==maxzoom
            # Deterministic gzip metadata and directory headers. Library directory payloads are unchanged.
            root,leaves,_=optimize_directories(entries,16384-127)
            def stable_gzip(b):
                return b[:4]+b'\0\0\0\0'+b[8:]
            root=stable_gzip(root)
            if leaves:
                # The leaf directory stream comprises concatenated gzip members; root entries specify boundaries.
                from pmtiles.tile import deserialize_directory
                leafbuf=bytearray(leaves)
                for e in deserialize_directory(root):
                    assert e.run_length==0
                    leafbuf[e.offset:e.offset+e.length]=stable_gzip(leaves[e.offset:e.offset+e.length])
                leaves=bytes(leafbuf)
            meta={'name':'erafield physical visual candidate','description':'Pinned Overture Base inspection tiles; filtered physical geography only; not production source-geometry compilation','attribution':'Overture Maps Foundation; © OpenStreetMap contributors (ODbL-1.0); Daylight Map Distribution; © ESA WorldCover project 2020 / Contains modified Copernicus Sentinel data (2020) processed by ESA WorldCover consortium (CC BY 4.0)','version':'2026-11-18.0','format':'pbf','vector_layers':[{'id':k,'minzoom':0,'maxzoom':maxzoom,'fields':{'kind':'String'} if k in ('inland_water','land_cover') else {}} for k in LAYERS]}
            meta_b=gzip.compress(json.dumps(meta,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode(),mtime=0)
            h.update(root_offset=127,root_length=len(root),metadata_offset=127+len(root),metadata_length=len(meta_b),leaf_directory_offset=127+len(root)+len(meta_b),leaf_directory_length=len(leaves),tile_data_offset=127+len(root)+len(meta_b)+len(leaves),tile_data_length=offset,addressed_tiles_count=addressed,tile_entries_count=len(entries),tile_contents_count=len(hashes),clustered=True,internal_compression=Compression.GZIP,min_zoom=tileid_to_zxy(entries[0].tile_id)[0],max_zoom=maxzoom)
            with partial.open('xb') as f:
                f.write(serialize_header(h));f.write(root);f.write(meta_b);f.write(leaves);data.seek(0);shutil.copyfileobj(data,f,8*1024*1024)
        os.replace(partial,out_path)
        # Re-read every tile and validate its exact schema and forbidden content.
        checked=0;seen_layers=collections.Counter()
        with out_path.open('rb') as f:
            rs=MmapSource(f)
            for zxy,b in all_tiles(rs):
                t=pbf.tile();t.ParseFromString(gzip.decompress(b));assert t.IsInitialized()
                for layer in t.layers:
                    assert layer.name in LAYERS and (list(layer.keys)==['kind'] if layer.name in ('inland_water','land_cover') else not layer.keys)
                    seen_layers[layer.name]+=len(layer.features)
                checked+=1
        assert checked==addressed
        assert all(seen_layers[k]==totals[k] for k in LAYERS)
        assert sha_file(source_path)==source_sha256,'source changed during compilation'
        receipt={'ok':True,'source':str(source_path),'source_sha256':sha_file(source_path),'output':str(out_path),'sha256':sha_file(out_path),'bytes':out_path.stat().st_size,'input_tiles':seen,'output_tiles':addressed,'unique_tiles':len(hashes),'zoom_counts':dict(zooms),'counts':dict(totals),'verified_counts':dict(seen_layers),'max_tile_gzip_bytes':max_tile,'max_tile_raw_bytes':max_raw,'raw_tile_total':raw_total,'scope':'private candidate derived from pinned inspection tiles; exact MVT geometry commands retained, feature selection only; no scenario geography'}
        out_path.with_suffix('.receipt.json').write_text(json.dumps(receipt,indent=2),encoding='utf-8')
        # Scratch is a reproducible derived copy, remove only after all audit checks pass.
        spool.unlink()
        print(json.dumps(receipt,indent=2),flush=True)
if __name__=='__main__':
    a=argparse.ArgumentParser();a.add_argument('source',type=Path);a.add_argument('output',type=Path);a.add_argument('--maxzoom',type=int,required=True);a.add_argument('--workers',type=int,default=6);a.add_argument('--source-sha256',required=True)
    x=a.parse_args();pack(x.source,x.output,x.maxzoom,x.workers,x.source_sha256)
