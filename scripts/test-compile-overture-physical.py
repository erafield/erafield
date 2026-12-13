from pathlib import Path
import importlib.util,sys,gzip,unittest
here=Path(__file__).parent
compiler=here/'compile-overture-physical.py'
if not compiler.exists():compiler=here/'compile-physical-v2.py'
spec=importlib.util.spec_from_file_location('physical_compiler',compiler)
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
pbf=m.pbf
def zz(v):return (v<<1) if v>=0 else ((-v<<1)-1)
def polygon(x,y,w,h):
    return [9,zz(x),zz(y),26,zz(w),0,0,zz(h),zz(-w),0,15]
def line(x,y,w):
    return [9,zz(x),zz(y),10,zz(w),0]
def add(tile,layer_name,kind,clazz,g,typ=3):
    layer=next((x for x in tile.layers if x.name==layer_name),None)
    if layer is None:
        layer=tile.layers.add();layer.name=layer_name;layer.version=2;layer.extent=4096
    f=layer.features.add();f.type=typ;f.id=1234;f.geometry.extend(g)
    for k,v in [('subtype',kind),('class',clazz),('id','forbidden-id'),('@name','forbidden-name')]:
        if v is None:continue
        if k not in layer.keys:layer.keys.append(k)
        f.tags.extend((list(layer.keys).index(k),len(layer.values)))
        layer.values.add().string_value=v
    return tuple(g)
class PhysicalCompilerTest(unittest.TestCase):
    def test_feature_selection_and_exact_geometry(self):
        t=pbf.tile();land=add(t,'land','land','land',polygon(20,20,800,400))
        add(t,'land','land','island',polygon(10,10,200,200))
        ocean=add(t,'water','ocean','ocean',polygon(0,0,4096,4096))
        lake=add(t,'water','lake','lake',polygon(100,100,80,80))
        add(t,'water','lake','lake',polygon(200,200,1,1))
        add(t,'water','physical','bay',polygon(100,100,100,100))
        add(t,'water','human_made','swimming_pool',polygon(100,100,100,100))
        river=add(t,'water','river','river',line(100,100,100),2)
        add(t,'water','stream','stream',line(100,100,100),2)
        forest=add(t,'land_cover','forest',None,polygon(100,100,100,100))
        add(t,'land_cover','urban',None,polygon(100,100,100,100))
        add(t,'land_cover','crop',None,polygon(100,100,100,100))
        add(t,'infrastructure','road','road',line(100,100,100),2)
        _,b,counts,_=m.process_tile(((8,1,1),gzip.compress(t.SerializeToString())))
        out=pbf.tile();out.ParseFromString(gzip.decompress(b))
        layers={x.name:x for x in out.layers}
        self.assertEqual(set(layers),set(m.LAYERS))
        self.assertEqual({k:len(v.features) for k,v in layers.items()},{k:1 for k in m.LAYERS})
        for name,expected in [('land',land),('ocean',ocean),('inland_water',lake),('river',river),('land_cover',forest)]:
            f=layers[name].features[0];self.assertEqual(tuple(f.geometry),expected);self.assertFalse(f.HasField('id'))
        self.assertEqual(list(layers['land_cover'].keys),['kind']);self.assertEqual(layers['land_cover'].values[0].string_value,'forest')
        self.assertEqual(list(layers['inland_water'].keys),['kind']);self.assertEqual(layers['inland_water'].values[0].string_value,'lake')
        for k in ('land','ocean','river'):self.assertEqual(list(layers[k].keys),[])
        _,low,_,_=m.process_tile(((5,1,1),gzip.compress(t.SerializeToString())))
        o=pbf.tile();o.ParseFromString(gzip.decompress(low));self.assertNotIn('river',[l.name for l in o.layers])
    def test_screen_measure(self):
        self.assertEqual(m.measure(polygon(100,100,80,80),4096,True),(100.0,False))
        self.assertEqual(m.measure(polygon(0,0,8,8),4096,True),(1.0,True))
        self.assertEqual(m.measure(line(100,100,80),4096,False),(10.0,False))
if __name__=='__main__':unittest.main()
