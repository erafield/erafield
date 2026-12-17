// Compiled only by the Windows fixture. Registry writes stay in memory.
using System;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Threading;
using System.Threading.Tasks;
using System.Collections.Generic;
using Microsoft.Win32;

internal sealed class FakeKey:IDisposable {
    internal static FakeKey key;
    public static FakeKey CurrentUser=new FakeKey();
    public static bool failWrite;
    Dictionary<string,object> values=new Dictionary<string,object>();
    public FakeKey CreateSubKey(string path){return key=key??new FakeKey();}
    public FakeKey OpenSubKey(string path,bool write=false){return key;}
    public void DeleteSubKey(string path,bool strict){key=null;}
    public int SubKeyCount {get{return 0;}}
    public int ValueCount {get{return values.Count;}}
    public void DeleteValue(string name,bool strict){values.Remove(name);}
    public void SetValue(string name,object value,RegistryValueKind kind){
        if(failWrite&&name=="InstallLocation"){failWrite=false;throw new IOException();}
        values[name]=value;
    }
    public object GetValue(string name,object other=null,RegistryValueOptions options=RegistryValueOptions.None){
        return values.ContainsKey(name)?values[name]:other;
    }
    public void Dispose(){}
}
internal static partial class VerifyInstall {
    sealed class FakeGitHub:HttpMessageHandler {
        public bool bad,interrupted,login;
        public int offset;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage req,CancellationToken cancel){
            var response=new HttpResponseMessage(HttpStatusCode.OK);
            var part=Parts[0];
            string url=req.RequestUri.AbsoluteUri;
            if(url.EndsWith("/device/code")){
                response.Content=new StringContent("{\"device_code\":\"fixture-code-123\",\"user_code\":\"DEMO-TEST\",\"verification_uri\":\"https://github.com/login/device\",\"interval\":1,\"expires_in\":120}");
            }else if(url.EndsWith("/oauth/access_token")){
                response.Content=new StringContent("{\"token_type\":\"bearer\",\"access_token\":\"fictional-test-value\"}");
            }else if(url.EndsWith("/tags/beta-v"+Version)){
                if(login&&req.Headers.Authorization==null)response.StatusCode=HttpStatusCode.NotFound;
                else response.Content=new StringContent("{\"tag_name\":\"beta-v"+Version+"\",\"prerelease\":true,\"draft\":false,\"assets\":[{\"id\":22,\"name\":\""+part.Rel+"\",\"size\":8,\"state\":\"uploaded\",\"digest\":\"sha256:"+part.Hash+"\"}]}");
            }else if(url.EndsWith("/assets/22")){
                Require(!login||req.Headers.Authorization!=null,"Missing authorization");
                response.StatusCode=HttpStatusCode.Redirect;
                response.Headers.Location=new Uri("https://release-assets.githubusercontent.com/fixture");
            }else{
                Require(url=="https://release-assets.githubusercontent.com/fixture"&&req.Headers.Authorization==null,"Credential forwarded");
                Require(offset==0?req.Headers.Range==null:req.Headers.Range.Ranges.Single().From==offset,"Wrong range");
                byte[] b=System.Text.Encoding.ASCII.GetBytes(bad?"abcdefgh":"01234567");
                response.Content=new ByteArrayContent(b.Skip(offset).Take(interrupted?4:8).ToArray());
                response.Content.Headers.ContentLength=8-offset;
                if(offset>0){
                    response.StatusCode=HttpStatusCode.PartialContent;
                    response.Content.Headers.ContentRange=new ContentRangeHeaderValue(offset,7,8);
                }
            }
            return Task.FromResult(response);
        }
    }
    internal static int Test(string mode){
        try{
            string root=Path.GetFullPath("data");
            Directory.CreateDirectory(root);
            string dest=Path.Combine(root,"erafield-beta");
            string side=Path.Combine(Source,Parts[0].Rel);
            if(mode=="saves"){
                PrepareProfileParent();
                Directory.CreateDirectory(Profile);
                File.WriteAllText(Local(Profile,".erafield-profile.json"),"fixture");
                string save=Local(Profile,"save.bin");
                File.WriteAllText(save,"preserve");
                File.WriteAllText(side,"01234567");
                WriteValues(Values(dest,OldVersion));
                Require(Install(dest,confirm=>true,null,i=>{})==0,"Stale registration with profile");
                Require(File.ReadAllText(save)=="preserve","Save changed");
                return 0;
            }
            if(mode=="path"){
                foreach(string path in new[]{root,@"\\server\share\erafield-beta",Path.Combine(root,@"..\erafield-beta"),Path.Combine(root,"erafield"),Path.Combine(dest,"erafield-beta")})
                    try{ChooseTarget(path);return 3;}catch(IOException){}
                Require(Destination(dest)==dest&&Destination(root)==dest,"Nested installation");
                Require(!Storage(new Uri("https://release-assets.githubusercontent.com.bad.test/path"))&&!Storage(new Uri("https://x@objects.githubusercontent.com/")),"Untrusted redirect");
                return 0;
            }
            if(mode=="fresh"||mode=="resume"||mode=="digest"||mode=="corrupt"){
                var api=new FakeGitHub{login=mode=="fresh"};
                bool prompted=false;
                var session=new MapSession(new HttpClient(api),CancellationToken.None,code=>{if(code=="DEMO-TEST")prompted=true;},(a,b)=>{});
                CreatePrivateStage(Downloads);
                if(mode=="corrupt")File.WriteAllText(Local(Downloads,Parts[0].Rel),"damaged!");
                else if(mode!="fresh"){
                    api.interrupted=mode=="resume";api.bad=mode=="digest";
                    try{session.Fetch(Downloads);return 4;}catch(DownloadException){}
                    api.offset=api.interrupted?4:0;api.bad=api.interrupted=false;
                    Require(new FileInfo(Local(Downloads,Parts[0].Rel)+".partial").Length==api.offset,"Partial recovery");
                }
                int install=Install(dest,null,()=>session.Fetch(Downloads),i=>{});
                Require(install==0,"Install code "+install);
                Require(prompted==api.login&&Absent(Local(Downloads,Parts[0].Rel)),"Login or cleanup");
                Check(Target,New,true);Check(GeoVersion,Geography,false);Registration(Version);
                return 0;
            }
            File.WriteAllText(side,"01234567");
            if(mode=="offline"||mode=="reuse"){
                Require(Install(dest,null,null,i=>{})==0,"Offline install");
                File.Delete(side);
                if(mode=="reuse"){
                    FakeKey.key=null;
                    Directory.Move(dest,Path.Combine(root,"prior"));
                    Require(Install(dest,null,()=>{throw new Exception("Network");},i=>{})==0,"Reused cache");
                }
                Check(Target,New,true);
                return 0;
            }
            if(mode=="foreign"){
                Directory.CreateDirectory(dest);
                File.WriteAllText(Path.Combine(dest,"unrelated.txt"),"preserve");
                Require(Install(dest,x=>true,null,i=>{})!=0&&File.ReadAllText(Path.Combine(dest,"unrelated.txt"))=="preserve","Foreign directory");
                return 0;
            }
            if(mode!="orphan")WriteValues(Values(mode=="moved"?Path.Combine(root,"gone","erafield-beta"):dest,mode=="unknown"?"99.99.99":OldVersion));
            if(mode=="orphan"||mode=="moved"||mode=="upgrade"||mode=="rollback"){
                Directory.CreateDirectory(dest);
                foreach(var e in Old)File.WriteAllText(Local(dest,e.Rel),"prior");
            }
            FakeKey.failWrite=mode=="rollback";
            int codeResult=Install(dest,msg=>mode!="decline",null,i=>{});
            if(mode=="unknown"||mode=="decline"){
                Require(codeResult==12&&Absent(dest),"Unapproved repair");return 0;
            }
            if(mode=="rollback"){
                Require(codeResult!=0,"Rollback refusal");
                Registration(OldVersion);Check(dest,Old,false);return 0;
            }
            Require(codeResult==0,"Install result "+codeResult);
            Registration(Version);Check(dest,New,true);
            if(mode=="upgrade"||mode=="orphan"||mode=="moved")Check(Backup,Old,false);
            return 0;
        }catch(Exception e){Console.Error.WriteLine(e);return 100;}
    }
}
class EntryPoint {public static int Main(string[] args){return VerifyInstall.Test(args[0]);}}
