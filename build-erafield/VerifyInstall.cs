// Installer custody helper. Compiled with exact reviewed C# compiler.
// Profile data is never rewritten. Hosted setup supplies its own map transport.
using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Diagnostics;
using System.Runtime.InteropServices;
using Microsoft.Win32;
using Microsoft.Win32.SafeHandles;
using System.Security.AccessControl;
using System.Security.Principal;

internal static partial class VerifyInstall {
    static readonly string InstallName=__DIRECTORY__;
    static readonly string DefaultParent=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Programs");
    static string Parent=DefaultParent;
    static string Target=Path.Combine(Parent,InstallName);
    static readonly string StageName=__STAGE__, FailedName=__FAILED__;
    static string Stage=Path.Combine(Parent,StageName);
    static readonly string BackupName=__BACKUP__;
    static string Backup=BackupName==null?null:Path.Combine(Parent,BackupName);
    static string Failed=Path.Combine(Parent,FailedName);
    static readonly string Version=__VERSION__;
    static string OldVersion=__OLD_VERSION__;
    static readonly string Profile=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),__PROFILE__);
    static readonly string GeoCache=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),"erafield-geography-cache");
    static readonly string GeoVersion=Path.Combine(GeoCache,__GEO_VERSION__);
    static readonly string RegistryKey=@"Software\Microsoft\Windows\CurrentVersion\Uninstall\"+InstallName;
    sealed class Entry {
        public readonly string Rel,Hash; public readonly long Bytes;
        public Entry(string r,long b,string h){Rel=r;Bytes=b;Hash=h;}
    }
    static Entry[] Old={__OLD__};
    static readonly Entry[] New={__NEW__};
    static readonly Entry[] Geography={__GEO__};
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
    static extern bool CreateDirectoryW(string path,IntPtr securityAttributes);
    // One command per process. Report only a fixed category to Setup, never
    // paths, registry contents or exception strings from the local machine.
    enum Refusal {
        Unknown=2,
        Running=10,
        Workspace=11,
        Registration=12,
        Files=13,
        Profile=14,
        Cache=15,
        Parts=16,
        Storage=17,
        MapDigest=18,
        Location=19,
        Current=20,
        DiskFull=21,
#if ATLAS_BOOTSTRAP
        Swap=23
#endif
    }
    static Refusal check=Refusal.Unknown;
    static int RefusalCode(Exception error){
        if(error is IOException && (error.HResult==unchecked((int)0x80070070) || error.HResult==unchecked((int)0x80070027)))
            return (int)Refusal.DiskFull;
        // A completed upgrade retains its predecessor backup. Diagnose a
        // repeated attempt only after the current registration AND image pass.
        if(check==Refusal.Workspace || check==Refusal.Registration){
            try{
                Registration(Version);
                Check(Target,New,true);
                return (int)Refusal.Current;
            }catch(IOException){}
            catch(UnauthorizedAccessException){}
            catch(System.Security.SecurityException){}
        }
        return (int)check;
    }
    static void Require(bool ok,string message){if(!ok)throw new IOException(message);}
    static bool Same(string a,string b){return String.Equals(a,b,StringComparison.OrdinalIgnoreCase);}
    static bool Absent(string p){
        if(p==null)return true;
        try{File.GetAttributes(p);return false;}
        catch(FileNotFoundException){return true;}
        catch(DirectoryNotFoundException){return true;}
    }
    static void Chain(string p){
        for(DirectoryInfo d=new DirectoryInfo(p);d!=null;d=d.Parent){
            Require(d.Exists,"Missing directory");
            Require((d.Attributes&FileAttributes.ReparsePoint)==0,"Reparse point");
        }
    }
    static string Local(string root,string relative){return Path.Combine(root,relative.Replace('/',Path.DirectorySeparatorChar));}
    static void CheckFile(string root,Entry e){
        string f=Local(root,e.Rel);
        Chain(Path.GetDirectoryName(f));
        FileAttributes a=File.GetAttributes(f);
        Require((a&(FileAttributes.Directory|FileAttributes.ReparsePoint))==0,"Nonregular file");
        // Full-image checks read multi-gigabyte maps repeatedly during an upgrade.
        // Batch sequential reads while preserving the same handle, byte count and SHA-256.
        int buffer=e.Bytes>=65536?65536:4096;
        using(var s=new FileStream(f,FileMode.Open,FileAccess.Read,FileShare.Read,buffer,FileOptions.SequentialScan)){
            Require(s.Length==e.Bytes,"Size mismatch: "+e.Rel);
            using(var h=SHA256.Create())Require(BitConverter.ToString(h.ComputeHash(s)).Replace("-","").ToLowerInvariant()==e.Hash,"Digest mismatch: "+e.Rel);
        }
    }
    static void Walk(string root,string current,HashSet<string> expectedFiles,HashSet<string> expectedDirs){
        foreach(string f in Directory.GetFileSystemEntries(current)){
            FileAttributes a=File.GetAttributes(f);
            Require((a&FileAttributes.ReparsePoint)==0,"Reparse point");
            string relative=f.Substring(root.Length+1).Replace('\\','/');
            if((a&FileAttributes.Directory)!=0){
                Require(expectedDirs.Remove(relative),"Unexpected directory: "+relative);
                Walk(root,f,expectedFiles,expectedDirs);
            } else Require(expectedFiles.Remove(relative),"Unexpected file: "+relative);
        }
    }
    static void CheckShape(string dir,Entry[] rows,bool generatedUninstaller){
        Chain(dir);
        var files=new HashSet<string>(rows.Select(e=>e.Rel),StringComparer.Ordinal);
        var dirs=new HashSet<string>(StringComparer.Ordinal);
        if(generatedUninstaller)files.Add("uninstall.exe");
        foreach(string p in files){string d=p;while(d.Contains("/")){d=d.Substring(0,d.LastIndexOf('/'));dirs.Add(d);}}
        Walk(dir,dir,files,dirs);
        Require(files.Count==0&&dirs.Count==0,"Missing installation files");
    }
    static void Check(string dir,Entry[] rows,bool generatedUninstaller){
        CheckShape(dir,rows,generatedUninstaller);
        foreach(Entry e in rows)CheckFile(dir,e);
        if(generatedUninstaller){
#if ATLAS_BOOTSTRAP
            CheckFile(dir,Uninstaller);
#endif
            using(var f=new FileStream(Path.Combine(dir,"uninstall.exe"),FileMode.Open,FileAccess.Read,FileShare.Read))
                Require(f.Length>64&&f.ReadByte()==77&&f.ReadByte()==90,"Invalid generated uninstaller");
        }
    }
    static void Closed(){
        foreach(Process p in Process.GetProcessesByName("erafield")){
            using(p){
                try{Require(!Same(p.MainModule.FileName,Path.Combine(Target,"erafield.exe")),"Close erafield before installing");}
                catch(InvalidOperationException){/* Process has exited. */}
            }
        }
    }
    static void Registration(string version){
        using(var k=Registry.CurrentUser.OpenSubKey(RegistryKey)){
            if(version==null){Require(k==null,"Unexpected existing registration");return;}
            Require(k!=null&&Same(k.GetValue("InstallLocation","") as string,Target)&&(k.GetValue("DisplayVersion","") as string)==version,"Unexpected installation registration");
        }
    }
    [StructLayout(LayoutKind.Sequential)]
    struct SecurityAttributes {
        public int Length; public IntPtr Descriptor;
        [MarshalAs(UnmanagedType.Bool)] public bool InheritHandle;
    }
    static void CheckProfileParent(string parent){
        Chain(parent);
        var owner=WindowsIdentity.GetCurrent().User;
        var system=new SecurityIdentifier(WellKnownSidType.LocalSystemSid,null);
        var acl=Directory.GetAccessControl(parent);
        Require(acl.AreAccessRulesCanonical&&acl.AreAccessRulesProtected&&owner.Equals(acl.GetOwner(typeof(SecurityIdentifier))),"Unowned or unprotected channel profile parent");
        var rules=acl.GetAccessRules(true,true,typeof(SecurityIdentifier)).Cast<FileSystemAccessRule>().ToArray();
        Require(rules.Length==2&&rules.Count(r=>owner.Equals(r.IdentityReference))==1&&rules.Count(r=>system.Equals(r.IdentityReference))==1,"Unexpected profile parent principals");
        foreach(var r in rules)
            Require(r.AccessControlType==AccessControlType.Allow&&r.FileSystemRights==FileSystemRights.FullControl&&r.InheritanceFlags==(InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit)&&r.PropagationFlags==PropagationFlags.None&&!r.IsInherited,"Unexpected profile parent access rule");
    }
    static void PrepareProfileParent(){
        string parent=Path.GetDirectoryName(Profile);
        if(!Absent(parent)){CheckProfileParent(parent);return;}
        Chain(Path.GetDirectoryName(parent));
        CreatePrivateStage(parent);
        CheckProfileParent(parent);
    }
    static void CreatePrivateStage(string parent){
        // Exclusive creation with the final private ACL, not a permission
        // repair of an existing directory or a broadly accessible precursor.
        var owner=WindowsIdentity.GetCurrent().User;
        var system=new SecurityIdentifier(WellKnownSidType.LocalSystemSid,null);
        var acl=new DirectorySecurity();
        acl.SetOwner(owner);acl.SetAccessRuleProtection(true,false);
        foreach(var sid in new[]{owner,system})
            acl.AddAccessRule(new FileSystemAccessRule(sid,FileSystemRights.FullControl,InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit,PropagationFlags.None,AccessControlType.Allow));
        byte[] binary=acl.GetSecurityDescriptorBinaryForm();
        IntPtr descriptor=IntPtr.Zero,attrs=IntPtr.Zero;
        try{
            descriptor=Marshal.AllocHGlobal(binary.Length);Marshal.Copy(binary,0,descriptor,binary.Length);
            var sa=new SecurityAttributes{Length=Marshal.SizeOf(typeof(SecurityAttributes)),Descriptor=descriptor,InheritHandle=false};
            attrs=Marshal.AllocHGlobal(sa.Length);Marshal.StructureToPtr(sa,attrs,false);
            Require(CreateDirectoryW(parent,attrs),"Exclusive channel profile parent creation refused");
        }finally{
            if(attrs!=IntPtr.Zero)Marshal.FreeHGlobal(attrs);
            if(descriptor!=IntPtr.Zero)Marshal.FreeHGlobal(descriptor);
        }
    }
    const long PartSize=1073741824L;
    const string CacheMarker="{\"schema\":\"erafield-geography-cache/1\",\"purpose\":\"verified-geography-only\"}\n";
    static bool AcceptsMapParts(){return InstallName=="erafield"||InstallName=="erafield-beta";}
    static void CheckCacheRoot(){
        Chain(GeoCache);
        string marker=Path.Combine(GeoCache,".erafield-geography-cache.json");
        Require((File.GetAttributes(marker)&(FileAttributes.Directory|FileAttributes.ReparsePoint))==0,"Invalid cache marker");
        Require(new FileInfo(marker).Length==76L&&File.ReadAllText(marker)==CacheMarker,"Unowned geography cache");
    }
    static void ReadParts(string folder,Entry e,Stream output){
        long left=e.Bytes;
        for(int i=0;left>0;i++){
            long size=Math.Min(left,PartSize);
            string name="erafield-geo-"+e.Hash+"-"+i.ToString("D4",System.Globalization.CultureInfo.InvariantCulture)+".part";
            string source=folder;
#if STABLE_SETUP_MAPS
            if(RemoteParts.Contains(name)){CheckProfileParent(Downloads);source=Downloads;}
#endif
            string file=Path.Combine(source,name);
            Require((File.GetAttributes(file)&(FileAttributes.Directory|FileAttributes.ReparsePoint))==0,"Invalid map part");
            using(var input=new FileStream(file,FileMode.Open,FileAccess.Read,FileShare.Read)){
                Require(input.Length==size,"Wrong map part size");
                if(output!=null)input.CopyTo(output,1024*1024);
            }
            left-=size;
        }
    }
    // A name alone is not proof of ownership. Reopen without following the
    // leaf, compare the file identity and dispose of that same locked object.
    static class OwnedFile {
        [StructLayout(LayoutKind.Sequential)]
        struct Info {
            public uint attributes,ctLo,ctHi,atLo,atHi,wtLo,wtHi,serial,sizeHi,sizeLo,links,indexHi,indexLo;
        }
        [DllImport("kernel32.dll")]
        static extern bool GetFileInformationByHandle(SafeFileHandle file,out Info info);
        [DllImport("kernel32.dll",CharSet=CharSet.Unicode,ExactSpelling=true)]
        static extern SafeFileHandle CreateFileW(string path,uint access,uint share,IntPtr security,uint disposition,uint flags,IntPtr template);
        [DllImport("kernel32.dll")]
        static extern bool SetFileInformationByHandle(SafeFileHandle file,int kind,ref int value,int size);
        public static string Identity(FileStream f){
            Info i;
            Require(GetFileInformationByHandle(f.SafeFileHandle,out i)&&i.links==1&&
                (i.attributes&(uint)(FileAttributes.ReparsePoint|FileAttributes.Directory))==0,"Unsafe file");
            return String.Format("{0:x8}{1:x8}{2:x8}{3:x8}{4:x8}",i.serial,i.indexHi,i.indexLo,i.ctHi,i.ctLo);
        }
        public static string Digest(FileStream f){
            Require(f.Length>0&&f.Length<=1024*1024,"Unexpected shortcut size");
            f.Position=0;
            using(var h=SHA256.Create())return BitConverter.ToString(h.ComputeHash(f)).Replace("-","");
        }
        public static void Remove(string path,string expected,bool shortcut){
            if(String.IsNullOrEmpty(expected))return;
            Chain(Path.GetDirectoryName(path));
            const uint readDelete=0x80010000,openExisting=3,openReparsePoint=0x00200000;
            using(var handle=CreateFileW(path,readDelete,0,IntPtr.Zero,openExisting,openReparsePoint,IntPtr.Zero)){
                if(handle.IsInvalid)return;
                using(var f=new FileStream(handle,FileAccess.Read)){
                    string identity=Identity(f);
                    if((shortcut?identity+":"+Digest(f):identity)!=expected)return;
                    int delete=1;
                    Require(SetFileInformationByHandle(handle,4,ref delete,sizeof(int)),"File cleanup refused");
                }
            }
        }
    }
    static void Shortcut(bool install){
        Require(InstallName=="erafield","Stable shortcut only");
        Registration(Version);
        string menu=Environment.GetFolderPath(Environment.SpecialFolder.Programs);
        Require(Path.IsPathRooted(menu),"Missing Start menu");
        Chain(menu);
        string link=Path.Combine(menu,"erafield.lnk");
        const string field="StartMenuReceipt";
        using(var key=Registry.CurrentUser.OpenSubKey(RegistryKey,true)){
            Require(key!=null,"Missing shortcut registration");
            if(!install){
                OwnedFile.Remove(link,key.GetValue(field,"") as string,true);
                return;
            }
            if(!Absent(link))return;
            string source=Path.Combine(Path.GetDirectoryName(typeof(VerifyInstall).Assembly.Location),"erafield.lnk");
            string created=null;
            try{
                using(var input=new FileStream(source,FileMode.Open,FileAccess.Read,FileShare.Read)){
                    OwnedFile.Identity(input);
                    string digest=OwnedFile.Digest(input);
                    input.Position=0;
                    using(var output=new FileStream(link,FileMode.CreateNew,FileAccess.ReadWrite,FileShare.None)){
                        created=OwnedFile.Identity(output);
                        input.CopyTo(output);
                        output.Flush();
                        Require(OwnedFile.Digest(output)==digest,"Shortcut copy failed");
                        key.SetValue(field,created+":"+digest,RegistryValueKind.String);
                    }
                }
            }catch{
                try{OwnedFile.Remove(link,created,false);}catch{/* Keep the original error. */}
                throw;
            }
        }
    }
    static void PrepareMaps(string folder,bool install){
        check=Refusal.Parts;
        Require(AcceptsMapParts()&&folder!=null&&Path.IsPathRooted(folder)&&Same(Path.GetFullPath(folder),folder),"Missing verified geography");
        Chain(folder);
#if STABLE_SETUP_MAPS
        // Preflight must not write or use the network. Begin rechecks the target
        // and profile before resolving any downloads in its own process.
        if(!install&&!offline)return;
        StableParts(folder);
#endif
        foreach(var e in Geography){
#if ATLAS_BOOTSTRAP
            if(Reusable.ContainsKey(e.Rel))continue;
#endif
            ReadParts(folder,e,null);
        }
        if(!install)return;
        check=Refusal.Storage;
        Chain(Path.GetDirectoryName(GeoCache));
        if(Absent(GeoCache)){
            Require(CreateDirectoryW(GeoCache,IntPtr.Zero),"Cache creation refused");
            Chain(GeoCache);
            using(var marker=new FileStream(Path.Combine(GeoCache,".erafield-geography-cache.json"),FileMode.CreateNew,FileAccess.Write)){
                var bytes=System.Text.Encoding.ASCII.GetBytes(CacheMarker);marker.Write(bytes,0,bytes.Length);
            }
        }
        CheckCacheRoot();
        string stage=Path.Combine(GeoCache,".staging-"+Guid.NewGuid().ToString("N"));
        var files=new Dictionary<string,string>();
        var dirs=new Stack<string>();
        CreatePrivateStage(stage);
        dirs.Push(stage);
        try{
            BuildMaps(folder,stage,files,dirs);
#if STABLE_SETUP_MAPS
            if(RemoteParts.Count>0)ReleaseParts(Downloads);
#endif
        }catch{
            // Never enumerate old staging trees or recursively delete a directory.
            foreach(var pair in files){
                try{OwnedFile.Remove(pair.Key,pair.Value,false);}catch{/* Preserve the original refusal. */}
            }
            foreach(string dir in dirs){
                try{Chain(dir);Directory.Delete(dir,false);}catch{/* Preserve unknown entries. */}
            }
            throw;
        }
    }
    static void BuildMaps(string folder,string stage,Dictionary<string,string> files,Stack<string> dirs){
        Chain(stage);
        foreach(var e in Geography){
            string file=Local(stage,e.Rel);
            string dir=Path.GetDirectoryName(file);
            var missing=new Stack<string>();
            for(string p=dir;!dirs.Contains(p);p=Path.GetDirectoryName(p)){
                Require(p!=null&&p.StartsWith(stage+Path.DirectorySeparatorChar,StringComparison.Ordinal),"Invalid map directory");
                missing.Push(p);
            }
            foreach(string p in missing){
                Chain(Path.GetDirectoryName(p));
                Require(CreateDirectoryW(p,IntPtr.Zero),"Cache directory creation refused");
                dirs.Push(p);
            }
            Chain(dir);
            using(var output=new FileStream(file,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
                files.Add(file,OwnedFile.Identity(output));
#if ATLAS_BOOTSTRAP
                string verified;
                if(Reusable.TryGetValue(e.Rel,out verified)){
                    CheckFile(verified,e);
                    using(var input=File.OpenRead(Local(verified,e.Rel)))input.CopyTo(output,1024*1024);
                    continue;
                }
#endif
                ReadParts(folder,e,output);
            }
        }
        // Verify all compiled-in paths, sizes and full hashes before exposing a cache.
        check=Refusal.MapDigest;
        Check(stage,Geography,false);
        CheckCacheRoot();
#if ATLAS_BOOTSTRAP
        string previous=null;
        if(!Absent(GeoVersion)){
            Require(replaceCache,"Cache appeared during install");
            InspectRetained(GeoVersion,0);
            previous=Path.Combine(GeoCache,".preserved-"+Guid.NewGuid().ToString("N"));
            Directory.Move(GeoVersion,previous);
        }
        try{
            Directory.Move(stage,GeoVersion);
            try{Check(GeoVersion,Geography,false);}
            catch{Directory.Move(GeoVersion,stage);throw;}
        }catch{
            if(previous!=null&&Absent(GeoVersion))Directory.Move(previous,GeoVersion);
            throw;
        }
#else
        Directory.Move(stage,GeoVersion);
        Check(GeoVersion,Geography,false);
#endif
    }

    static void CheckProfile(string folder=null,bool install=false){
        // Only Apply may exclusively create an
        // absent private channel parent, after verifying the cache and stage.
        string parent=Path.GetDirectoryName(Profile);
        check=Refusal.Profile;
        if(!Absent(parent))CheckProfileParent(parent);
        else Chain(Path.GetDirectoryName(parent));
        if(!Absent(Profile)){
            Chain(Profile);
            string marker=Path.Combine(Profile,".erafield-profile.json");
            var a=File.GetAttributes(marker);
            Require((a&(FileAttributes.Directory|FileAttributes.ReparsePoint))==0,"Missing or linked owned profile marker");
        }
        check=Refusal.Cache;
#if ATLAS_BOOTSTRAP
        PlanMaps();
        if(!replaceCache&&Reusable.Count==Geography.Length)return;
#else
        if(!Absent(GeoCache)){
            CheckCacheRoot();
            if(!Absent(GeoVersion)){Check(GeoVersion,Geography,false);return;}
        }
        // Existing beta profiles retain the exact historical input path.
        // Never pull missing geography from the other channel's profile.
        if(!Absent(Profile)&&Geography.All(e=>!Absent(Local(Profile,e.Rel)))){
            Chain(Profile);foreach(var e in Geography)CheckFile(Profile,e);return;
        }
#endif
        PrepareMaps(folder,install);
    }
    static void SelectPredecessor(){
        check=Refusal.Registration;
        using(var key=Registry.CurrentUser.OpenSubKey(RegistryKey)){
            if(key==null)return;
            string registered=key.GetValue("DisplayVersion","") as string;
            SelectVersion(registered);
        }
    }
    static void SelectVersion(string registered){
        if(registered==OldVersion)return;
        __SELECT_PREDECESSOR__
    }
    static bool Existing(){
        check=Refusal.Registration;
#if ATLAS_BOOTSTRAP
        if(repair){CheckRepair();return adopt;}
#endif
        if(Absent(Target)){Registration(null);return false;}
        Require(OldVersion!=null&&Backup!=null,"No reviewed upgrade predecessor for existing installation");
        Registration(OldVersion);
        check=Refusal.Files;
#if ATLAS_BOOTSTRAP
        CheckPrior(Target);
#else
        Check(Target,Old,false);
#endif
        return true;
    }
    static void Preflight(bool staged,string folder=null,bool install=false){
        check=Refusal.Running;
        Closed();
        check=Refusal.Location;
        if(Absent(Parent)){
            Chain(Path.GetDirectoryName(Parent));
            if(install)Require(CreateDirectoryW(Parent,IntPtr.Zero),"Programs directory creation refused");
        }
        if(!Absent(Parent))Chain(Parent);
#if ATLAS_BOOTSTRAP
        if(!repair)
#endif
        SelectPredecessor();
        check=Refusal.Workspace;
        Require(Absent(Backup)&&Absent(Failed),"Prior upgrade workspace exists; preserve and inspect");
        // Each channel now has a distinct profile; concurrent play still uses one fixed port.
        if(staged)Check(Stage,New,true);
        else Require(Absent(Stage),"Existing staging directory");
        Existing();CheckProfile(folder,install);
    }
    static void Begin(string folder){
        Preflight(false,folder,true);
        check=Refusal.Location;
#if ATLAS_BOOTSTRAP
        CreatePrivateStage(Stage);
#else
        Require(CreateDirectoryW(Stage,IntPtr.Zero),"Stage directory creation refused");
#endif
        Chain(Stage);
    }
    static void Apply(){
        Preflight(true);
        bool existing=Existing();
        PrepareProfileParent();CheckProfile();
#if ATLAS_BOOTSTRAP
        check=Refusal.Swap;
#endif
        if(existing)Directory.Move(Target,Backup);
        bool moved=false;
        try{
            Directory.Move(Stage,Target);moved=true;
            Check(Target,New,true);
#if ATLAS_BOOTSTRAP
            if(existing)CheckPrior(Backup);
#else
            if(existing)Check(Backup,Old,false);
#endif
        }catch{
            // Never move a foreign target that appeared after preflight.
            if(moved){Require(Absent(Failed),"Rollback conflict");Directory.Move(Target,Failed);}
            if(existing&&Absent(Target))Directory.Move(Backup,Target);
            throw;
        }
    }
    // Only the fixed, verified backup used in this upgrade is eligible.
    // Unknown or edited files are always preserved for manual recovery.
    static void RollbackRegistration(string previous){
        Closed();
        SelectVersion(previous);
        Require(Backup!=null&&OldVersion==previous&&Absent(Failed),"Unknown rollback target");
        Check(Backup,Old,false);
        Check(Target,New,true);
        using(var key=Registry.CurrentUser.OpenSubKey(RegistryKey,true)){
            Require(key!=null&&Same(key.GetValue("InstallLocation","") as string,Target),"Registration changed");
            string version=key.GetValue("DisplayVersion","") as string;
            Require(version==Version||version==OldVersion,"Foreign registration");
            Directory.Move(Target,Failed);
            try{Directory.Move(Backup,Target);}
            catch{if(Absent(Target))Directory.Move(Failed,Target);throw;}
            key.SetValue("DisplayVersion",OldVersion,RegistryValueKind.String);
        }
        Check(Target,Old,false);
        Registration(OldVersion);
    }
    static int Main(string[] args){
        try{
#if ATLAS_REMOVE
            if(args.Length!=2||args[0]!="uninstall")return 2;
            ChooseTarget(args[1]);
#endif
            if(args.Length==3&&args[0]=="rollback"&&Same(args[1],Target)&&Same(Path.GetFullPath(args[1]),Target)){
                RollbackRegistration(args[2]);return 0;
            }
#if STABLE_SETUP_MAPS
            if(args.Length==4&&args[3]=="/OFFLINE"&&(args[0]=="begin"||args[0]=="preflight")){
                offline=true;args=args.Take(3).ToArray();
            }
#endif
            bool parts=args.Length==3&&AcceptsMapParts()&&(args[0]=="preflight"||args[0]=="begin");
            string folder=parts?args[2]:null;
            Require((args.Length==2||parts)&&Same(args[1],Target)&&Same(Path.GetFullPath(args[1]),Target),"Incorrect fixed target");
            switch(args[0]){
                case "preflight": Preflight(false,folder);return 0;
                case "begin": Begin(folder);return 0;
                case "apply": Apply();return 0;
                case "installed": Registration(Version);Check(Target,New,true);return 0;
                case "shortcut-install": Shortcut(true);return 0;
                case "shortcut-remove": Shortcut(false);return 0;
                case "uninstall": Closed();Registration(Version);Check(Target,New,true);return 0;
                default:return 3;
            }
        }catch(Exception e){
            Console.Error.WriteLine(e.Message);
            return args.Length>0&&(args[0]=="preflight"||args[0]=="begin")?RefusalCode(e):2;
        }
    }
}
