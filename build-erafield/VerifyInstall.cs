// Installer custody helper. Compiled with exact reviewed C# compiler.
// No profile writes, download, process termination or recursive deletion.
using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Diagnostics;
using System.Runtime.InteropServices;
using Microsoft.Win32;
using System.Security.AccessControl;
using System.Security.Principal;

internal static class VerifyInstall {
    static readonly string InstallName=__DIRECTORY__;
    static readonly string Parent=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Programs");
    static readonly string Target=Path.Combine(Parent,InstallName);
    static readonly string Stage=Path.Combine(Parent,__STAGE__);
    static readonly string BackupName=__BACKUP__;
    static readonly string Backup=BackupName==null?null:Path.Combine(Parent,BackupName);
    static readonly string Failed=Path.Combine(Parent,__FAILED__);
    static readonly string Version=__VERSION__, OldVersion=__OLD_VERSION__;
    static readonly string Profile=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),__PROFILE__);
    static readonly string GeoCache=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),"erafield-geography-cache");
    static readonly string GeoVersion=Path.Combine(GeoCache,__GEO_VERSION__);
    static readonly string RegistryKey=@"Software\Microsoft\Windows\CurrentVersion\Uninstall\"+InstallName;
    sealed class Entry {
        public readonly string Rel,Hash; public readonly long Bytes;
        public Entry(string r,long b,string h){Rel=r;Bytes=b;Hash=h;}
    }
    static readonly Entry[] Old={__OLD__};
    static readonly Entry[] New={__NEW__};
    static readonly Entry[] Geography={__GEO__};
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
    static extern bool CreateDirectoryW(string path,IntPtr securityAttributes);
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
        using(var s=new FileStream(f,FileMode.Open,FileAccess.Read,FileShare.Read)){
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
    static void Check(string dir,Entry[] rows,bool generatedUninstaller){
        Chain(dir);
        var files=new HashSet<string>(rows.Select(e=>e.Rel),StringComparer.Ordinal);
        var dirs=new HashSet<string>(StringComparer.Ordinal);
        if(generatedUninstaller)files.Add("uninstall.exe");
        foreach(string p in files){string d=p;while(d.Contains("/")){d=d.Substring(0,d.LastIndexOf('/'));dirs.Add(d);}}
        Walk(dir,dir,files,dirs);
        Require(files.Count==0&&dirs.Count==0,"Missing installation files");
        foreach(Entry e in rows)CheckFile(dir,e);
        if(generatedUninstaller){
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
        CheckProfileParent(parent);
    }
    static void CheckProfile(){
        // Preflight is read-only. Only Apply may exclusively create an
        // absent private channel parent, after verifying the cache and stage.
        string parent=Path.GetDirectoryName(Profile);
        if(!Absent(parent))CheckProfileParent(parent);
        else Chain(Path.GetDirectoryName(parent));
        if(!Absent(Profile)){
            Chain(Profile);
            string marker=Path.Combine(Profile,".erafield-profile.json");
            var a=File.GetAttributes(marker);
            Require((a&(FileAttributes.Directory|FileAttributes.ReparsePoint))==0,"Missing or linked owned profile marker");
        }
        if(!Absent(GeoCache)){
            Chain(GeoCache);
            string marker=Path.Combine(GeoCache,".erafield-geography-cache.json");
            var a=File.GetAttributes(marker);
            Require((a&(FileAttributes.Directory|FileAttributes.ReparsePoint))==0,"Invalid geography cache marker");
            Require(new FileInfo(marker).Length==76L&&File.ReadAllText(marker)=="{\"schema\":\"erafield-geography-cache/1\",\"purpose\":\"verified-geography-only\"}\n","Unowned geography cache");
            if(!Absent(GeoVersion)){Check(GeoVersion,Geography,false);return;}
        }
        // Existing beta profiles retain the exact historical input path.
        // Never pull missing geography from the other channel's profile.
        Chain(Profile);
        foreach(var e in Geography)CheckFile(Profile,e);
    }
    static bool Existing(){
        if(Absent(Target)){Registration(null);return false;}
        Require(OldVersion!=null&&Backup!=null,"No reviewed upgrade predecessor for existing installation");
        Registration(OldVersion);
        Check(Target,Old,false);
        return true;
    }
    static void Preflight(bool staged){
        Closed();Chain(Parent);
        Require(Absent(Backup)&&Absent(Failed),"Prior upgrade workspace exists; preserve and inspect");
        // Each channel now has a distinct profile; concurrent play still uses one fixed port.
        if(staged)Check(Stage,New,true);
        else Require(Absent(Stage),"Existing staging directory");
        CheckProfile();Existing();
    }
    static void Begin(){
        Preflight(false);
        Require(CreateDirectoryW(Stage,IntPtr.Zero),"Stage directory creation refused");
        Chain(Stage);
    }
    static void Apply(){
        Preflight(true);
        bool existing=Existing();
        PrepareProfileParent();CheckProfile();
        if(existing)Directory.Move(Target,Backup);
        bool moved=false;
        try{
            Directory.Move(Stage,Target);moved=true;
            Check(Target,New,true);
            if(existing)Check(Backup,Old,false);
        }catch{
            // Never move a foreign target that appeared after preflight.
            if(moved){Require(Absent(Failed),"Rollback conflict");Directory.Move(Target,Failed);}
            if(existing&&Absent(Target))Directory.Move(Backup,Target);
            throw;
        }
    }
    static int Main(string[] args){
        try{
            Require(args.Length==2&&Same(args[1],Target)&&Same(Path.GetFullPath(args[1]),Target),"Incorrect fixed target");
            switch(args[0]){
                case "preflight": Preflight(false);return 0;
                case "begin": Begin();return 0;
                case "apply": Apply();return 0;
                case "installed": Registration(Version);Check(Target,New,true);return 0;
                case "uninstall": Closed();Registration(Version);Check(Target,New,true);return 0;
                default:return 3;
            }
        }catch(Exception e){Console.Error.WriteLine(e.Message);return 2;}
    }
}
