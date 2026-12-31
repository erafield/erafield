// Setup uses only the public client ID. Access tokens live in memory for
// this download. A signed storage redirect never receives GitHub credentials.
using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Collections.Generic;
using System.Text.RegularExpressions;
#if STABLE_SETUP_MAPS
using System.IO.MemoryMappedFiles;
#else
using System.Web.Script.Serialization;
#endif
using System.Security.Cryptography;
using System.Runtime.InteropServices;
using System.Globalization;

internal static partial class VerifyInstall {
    sealed class DownloadException:Exception {}
    static Entry[] needed;
    static Entry[] Needed {get{return needed??Parts;}}
    internal static long MapBytes {get{return Needed.Sum(p=>p.Bytes);}}
#if STABLE_SETUP_MAPS
    static readonly string Downloads=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"erafield-stable-map-downloads");
    static readonly HashSet<string> RemoteParts=new HashSet<string>(StringComparer.Ordinal);
    static bool offline;
    // The setup host and verifier run from the same per-install NSIS directory.
    // The optional four-byte display channel is never used for verification.
    static MemoryMappedViewAccessor OpenProgress(){
        try{
            string folder=new DirectoryInfo(AppDomain.CurrentDomain.BaseDirectory).Name;
            using(var shared=MemoryMappedFile.OpenExisting(@"Local\erafield.maps."+folder,MemoryMappedFileRights.ReadWrite))
                return shared.CreateViewAccessor(0,4);
        }catch(IOException){return null;}catch(UnauthorizedAccessException){return null;}
    }
    static void StableParts(string folder){
        RemoteParts.Clear();
        foreach(var part in Parts){
            try{CheckFile(folder,part);}
            catch(IOException){RemoteParts.Add(part.Rel);}
            catch(UnauthorizedAccessException){RemoteParts.Add(part.Rel);}
        }
        needed=Parts.Where(p=>RemoteParts.Contains(p.Rel)).ToArray();
        if(needed.Length==0)return;
        Require(!offline,"Missing verified offline maps");
        using(var view=OpenProgress()){
            int previous=-1;
            FetchMaps(CancellationToken.None,null,delegate(long done,long total){
                int percent=(int)(done*100/total);
                if(view!=null&&percent!=previous)view.Write(0,percent+1);
                previous=percent;
            });
        }
    }
#else
    static readonly string Downloads=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"erafield-beta-map-downloads");
    // Only the files whose full, pinned digest matched can be reused. Keep
    // downloads separate from maps and never write into a legacy profile.
    static readonly Dictionary<string,string> Reusable=new Dictionary<string,string>();
    static bool replaceCache;
    static void PlanMaps(){
        Reusable.Clear();replaceCache=false;
        if(!Absent(GeoCache))CheckCacheRoot();
        if(!Absent(GeoVersion)){
            InspectRetained(GeoVersion,0);
            replaceCache=true;
        }
        foreach(var e in Geography){
            foreach(var root in new[]{GeoVersion,Profile}){
                if(Absent(root)||Absent(Local(root,e.Rel)))continue;
                var file=Local(root,e.Rel);
                Chain(Path.GetDirectoryName(file));
                Require((File.GetAttributes(file)&(FileAttributes.Directory|FileAttributes.ReparsePoint))==0,"Invalid map file");
                try{CheckFile(root,e);Reusable.Add(e.Rel,root);break;}
                catch(IOException){/* Rebuild only from a separately verified source. */}
            }
        }
        needed=Parts.Where(p=>Geography.Any(e=>!Reusable.ContainsKey(e.Rel)&&
            p.Rel.StartsWith("erafield-geo-"+e.Hash+"-",StringComparison.Ordinal))).ToArray();
        if(replaceCache&&Reusable.Count==Geography.Length&&Reusable.Values.All(x=>x==GeoVersion)){
            // Preserve strict tree checks, including unexpected files.
            try{CheckShape(GeoVersion,Geography,false);replaceCache=false;}
            catch(IOException){replaceCache=true;}
        }
    }
    static bool CompleteLocalParts(string root){
        try{
            Chain(root);
            foreach(var p in Needed)CheckFile(root,p);
            return true;
        }catch(IOException){return false;}catch(UnauthorizedAccessException){return false;}
    }
#endif
    static void Valid(bool ok){if(!ok)throw new DownloadException();}
    internal static bool Storage(Uri u){
        return u!=null&&u.IsAbsoluteUri&&u.Scheme=="https"&&u.IsDefaultPort&&u.UserInfo==""&&
            (u.Host=="release-assets.githubusercontent.com"||u.Host=="objects.githubusercontent.com");
    }
    internal static bool RangeMatches(HttpResponseMessage r,long start,long size){
        var h=r.Content.Headers;
        if(h.ContentLength!=size-start||h.ContentEncoding.Count!=0)return false;
        if(start==0&&r.StatusCode==HttpStatusCode.OK)return true;
        var range=h.ContentRange;
        return r.StatusCode==HttpStatusCode.PartialContent&&range!=null&&range.Unit=="bytes"&&
            range.From==start&&range.To==size-1&&range.Length==size;
    }
    // Never append to an alias of another file, even inside the private scratch directory.
    [StructLayout(LayoutKind.Sequential)]
    struct FileInfoByHandle {
        public uint attributes,ctLo,ctHi,atLo,atHi,wtLo,wtHi,serial,sizeHi,sizeLo,links,indexHi,indexLo;
    }
    [DllImport("kernel32.dll",SetLastError=true)]
    static extern bool GetFileInformationByHandle(Microsoft.Win32.SafeHandles.SafeFileHandle f,out FileInfoByHandle info);
    static FileStream OpenPartial(string path,long limit){
        if(!Absent(path))Require((File.GetAttributes(path)&(FileAttributes.ReparsePoint|FileAttributes.Directory))==0,"Invalid partial file");
        var f=new FileStream(path,FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None);
        FileInfoByHandle info;
        if(!GetFileInformationByHandle(f.SafeFileHandle,out info)||info.links!=1||f.Length>limit){
            f.Dispose();throw new IOException("Unsafe partial file");
        }
        f.Position=f.Length;
        return f;
    }
    sealed class MapSession {
        readonly HttpClient http;
        readonly CancellationToken cancel;
        readonly Action<long,long> report;
#if !STABLE_SETUP_MAPS
        const string Releases="https://api.github.com/repos/erafield/erafield/releases/";
        const string Login="https://github.com/login/";
        readonly Action<string> code;
        string token;
#endif
        public MapSession(HttpClient client,CancellationToken stop,Action<string> device,Action<long,long> progress){
            http=client;cancel=stop;report=progress;
#if !STABLE_SETUP_MAPS
            code=device;
#endif
        }
        HttpResponseMessage Send(string url,string form=null,bool binary=false,long start=0,bool storage=false){
            using(var req=new HttpRequestMessage(form==null?HttpMethod.Get:HttpMethod.Post,url)){
                req.Headers.UserAgent.ParseAdd("erafield-setup/"+Version);
                req.Headers.Accept.ParseAdd(binary?"application/octet-stream":"application/json");
                req.Headers.AcceptEncoding.ParseAdd("identity");
                if(start>0)req.Headers.Range=new RangeHeaderValue(start,null);
#if !STABLE_SETUP_MAPS
                if(form!=null)req.Content=new StringContent("client_id="+Client+"&"+form,System.Text.Encoding.UTF8,"application/x-www-form-urlencoded");
                if(token!=null&&!storage&&url.StartsWith(Releases,StringComparison.Ordinal))
                    req.Headers.Authorization=new AuthenticationHeaderValue("Bearer",token);
#endif
                return http.SendAsync(req,HttpCompletionOption.ResponseHeadersRead,cancel).GetAwaiter().GetResult();
            }
        }
#if !STABLE_SETUP_MAPS
        Dictionary<string,object> Json(HttpResponseMessage r,int bound){
            using(r){
                Valid(r.StatusCode==HttpStatusCode.OK);
                using(var ct=CancellationTokenSource.CreateLinkedTokenSource(cancel)){
                    ct.CancelAfter(30000);
                    using(ct.Token.Register(r.Dispose))
                    using(var body=r.Content.ReadAsStreamAsync().GetAwaiter().GetResult())
                    using(var buf=new MemoryStream()){
                        byte[] block=new byte[8192];int n;
                        while((n=body.Read(block,0,block.Length))>0){Valid(buf.Length+n<=bound);buf.Write(block,0,n);}
                        return new JavaScriptSerializer{MaxJsonLength=bound,RecursionLimit=32}
                            .Deserialize<Dictionary<string,object>>(System.Text.Encoding.UTF8.GetString(buf.ToArray()));
                    }
                }
            }
        }
        static string Field(Dictionary<string,object> row,string key){
            object v;return row.TryGetValue(key,out v)?v as string:null;
        }
        void Authenticate(){
            var res=Json(Send(Login+"device/code","scope=offline_access"),16384);
            var user=Field(res,"user_code");var device=Field(res,"device_code");
            Valid(Field(res,"verification_uri")==Login+"device"&&Regex.IsMatch(user??"",@"\A[A-Z0-9]{4}-[A-Z0-9]{4}\z")&&
                Regex.IsMatch(device??"",@"\A[a-zA-Z0-9._-]{12,512}\z"));
            int delay=res.ContainsKey("interval")?(int)res["interval"]:5,life=(int)res["expires_in"];
            Valid(delay>=1&&delay<=60&&life>0&&life<=1800);
            var end=DateTime.UtcNow.AddSeconds(life);
            code(user);
            while(DateTime.UtcNow.AddSeconds(delay)<end){
                if(cancel.WaitHandle.WaitOne(delay*1000))cancel.ThrowIfCancellationRequested();
                var result=Json(Send(Login+"oauth/access_token","grant_type=urn:ietf:params:oauth:grant-type:device_code&device_code="+device),16384);
                string error=Field(result,"error");
                if(error=="authorization_pending")continue;
                if(error=="slow_down"){delay+=5;continue;}
                token=Field(result,"access_token");
                Valid(error==null&&Field(result,"token_type")=="bearer"&&Regex.IsMatch(token??"",@"\A[a-zA-Z0-9._-]{12,512}\z"));
                code(null);return;
            }
            throw new DownloadException();
        }
        Dictionary<string,long> Locate(){
            string tag="beta-v"+Version,url=Releases+"tags/"+tag;
            var res=Send(url);
            if(res.StatusCode==HttpStatusCode.NotFound||res.StatusCode==HttpStatusCode.Unauthorized){
                res.Dispose();Authenticate();res=Send(url);
            }
            var release=Json(res,2*1024*1024);
            Valid(Field(release,"tag_name")==tag&&!(bool)release["draft"]&&(bool)release["prerelease"]);
            var assets=((System.Collections.IEnumerable)release["assets"]).Cast<Dictionary<string,object>>().ToArray();
            var ids=new Dictionary<string,long>();
            foreach(var p in Parts){
                var item=assets.Single(a=>Field(a,"name")==p.Rel);
                long id=Convert.ToInt64(item["id"],CultureInfo.InvariantCulture);
                Valid(id>0&&Field(item,"state")=="uploaded"&&Convert.ToInt64(item["size"])==p.Bytes&&Field(item,"digest")=="sha256:"+p.Hash);
                ids.Add(p.Rel,id);
            }
            return ids;
        }
#endif
        HttpResponseMessage Asset(string url,long start){
            var r=Send(url,null,true,start);
            if(r.StatusCode!=HttpStatusCode.Redirect)return r;
            var u=r.Headers.Location;r.Dispose();Valid(Storage(u));
            return Send(u.AbsoluteUri,null,true,start,true);
        }
        void Transfer(Entry p,string url,FileStream file,long done){
            var start=file.Length;
            report(done+start,MapBytes);
            if(start<p.Bytes){
                using(var r=Asset(url,start))
                using(var ct=CancellationTokenSource.CreateLinkedTokenSource(cancel)){
                    if(start>0&&r.StatusCode==HttpStatusCode.OK&&RangeMatches(r,0,p.Bytes)){
                        file.SetLength(0);file.Position=0;start=0;
                    }
                    Valid(RangeMatches(r,start,p.Bytes));
                    ct.CancelAfter(60000);
                    using(ct.Token.Register(r.Dispose))
                    using(var body=r.Content.ReadAsStreamAsync().GetAwaiter().GetResult()){
                        byte[] buf=new byte[131072];int n;
                        while((n=body.Read(buf,0,buf.Length))>0){
                            cancel.ThrowIfCancellationRequested();
                            Valid(n<=p.Bytes-file.Position);
                            file.Write(buf,0,n);ct.CancelAfter(60000);report(done+file.Position,MapBytes);
                        }
                    }
                }
            }
            Valid(file.Length==p.Bytes);
            file.Flush(true);file.Position=0;
            using(var h=SHA256.Create()){
                if(BitConverter.ToString(h.ComputeHash(file)).Replace("-","").ToLowerInvariant()!=p.Hash){
                    file.SetLength(0);throw new DownloadException();
                }
            }
        }
        public string Fetch(string dir){
#if !STABLE_SETUP_MAPS
            Dictionary<string,long> ids=null;
#endif
            long done=0;
            foreach(var p in Needed){
                cancel.ThrowIfCancellationRequested();
                CheckProfileParent(dir);
                string file=Path.Combine(dir,p.Rel);
                if(!Absent(file)){
                    try{CheckFile(dir,p);}
                    catch(IOException){
                        // Only the private download scratch area is disposable.
                        // Leave external parts, the installed cache and links alone.
                        CheckProfileParent(dir);
                        Valid((File.GetAttributes(file)&(FileAttributes.ReparsePoint|FileAttributes.Directory))==0);
                        File.Delete(file);
                    }
                }
                if(Absent(file)){
#if STABLE_SETUP_MAPS
                    string url="https://github.com/erafield/erafield/releases/download/"+MapTag+"/"+p.Rel;
#else
                    if(ids==null)ids=Locate();
                    string url=Releases+"assets/"+ids[p.Rel].ToString(CultureInfo.InvariantCulture);
#endif
                    using(var output=OpenPartial(file+".partial",p.Bytes))Transfer(p,url,output,done);
                    File.Move(file+".partial",file);
                }
                done+=p.Bytes;report(done,MapBytes);
            }
            return dir;
        }
    }
    internal static string FetchMaps(CancellationToken cancel,Action<string> code,Action<long,long> report){
        try{
            Chain(Path.GetDirectoryName(Downloads));
            if(Absent(Downloads))CreatePrivateStage(Downloads);
            CheckProfileParent(Downloads);
            long extra=0;
            foreach(var p in Needed){
                string file=Local(Downloads,p.Rel);
                if(!Absent(file))continue;
                if(Absent(file+".partial"))extra+=p.Bytes;
                else using(var partial=OpenPartial(file+".partial",p.Bytes))extra+=p.Bytes-partial.Length;
            }
            var disk=new DriveInfo(Path.GetPathRoot(Downloads));
            var mapDisk=new DriveInfo(Path.GetPathRoot(GeoCache));
            long installed=Geography.Sum(p=>p.Bytes);
            var gameDisk=new DriveInfo(Path.GetPathRoot(Target));
            long game=New.Sum(e=>e.Bytes);
#if !STABLE_SETUP_MAPS
            game+=Uninstaller.Bytes;
#endif
            if(disk.AvailableFreeSpace<extra+(Same(disk.Name,mapDisk.Name)?installed:0)+(Same(disk.Name,gameDisk.Name)?game:0)||
                mapDisk.AvailableFreeSpace<installed+(Same(mapDisk.Name,gameDisk.Name)?game:0)||gameDisk.AvailableFreeSpace<game)
                throw new IOException("Not enough disk space",unchecked((int)0x80070070));
            ServicePointManager.SecurityProtocol=SecurityProtocolType.Tls12;
            using(var http=new HttpClient(new HttpClientHandler{AllowAutoRedirect=false,UseCookies=false,UseDefaultCredentials=false})){
                http.Timeout=TimeSpan.FromSeconds(60);
                return new MapSession(http,cancel,code,report).Fetch(Downloads);
            }
        }catch(Exception e){
            cancel.ThrowIfCancellationRequested();
            if(e is IOException&&e.HResult==unchecked((int)0x80070070))throw;
            throw new DownloadException();
        }
    }
    static void ReleaseParts(string dir){
        if(!Same(dir,Downloads))return;
        try{
            CheckProfileParent(dir);
            foreach(var part in Needed){
                var file=Local(dir,part.Rel);
                if(!Absent(file)&&(File.GetAttributes(file)&FileAttributes.ReparsePoint)==0)File.Delete(file);
            }
        }catch(IOException){}catch(UnauthorizedAccessException){}
    }
}
