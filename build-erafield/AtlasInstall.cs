// Windows beta only. No shell command, account or profile repair. A repair can
// replace a missing registration or rebind a known, absent beta location.
using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Collections.Generic;
using Microsoft.Win32;

internal static partial class VerifyInstall {
    static bool repair,adopt,restoreFiles;
    // A partially damaged image is never executed, merged or discarded. Only
    // repair a registered copy anchored by a known, intact binary. Foreign
    // folders, links and unknown versions remain outside this path.
    static void InspectRetained(string dir,int depth){
        Require(depth<48,"Unexpected directory depth");
        Chain(dir);
        foreach(var file in Directory.GetFileSystemEntries(dir)){
            var attr=File.GetAttributes(file);
            Require((attr&FileAttributes.ReparsePoint)==0,"Linked install entry");
            if((attr&FileAttributes.Directory)!=0)InspectRetained(file,depth+1);
        }
    }
    static void CheckRetained(string dir){
        InspectRetained(dir,0);
        foreach(var e in Old){
            if(e.Rel!="erafield.exe"&&e.Rel!="resources/app.asar"&&e.Rel!="uninstall.exe")continue;
            try{CheckFile(dir,e);return;}catch(IOException){}
        }
        throw new IOException("No verified application binary");
    }
    static void CheckPrior(string dir){
        if(restoreFiles)CheckRetained(dir);
        else Check(dir,Old,false);
    }
    static bool OfferFileRepair(string[] prior,Func<string,bool> consent){
        if(consent==null||prior==null||OldVersion!=prior[1]||!prior.SequenceEqual(Values(Target,OldVersion))||!Matches(prior))return false;
        CheckRetained(Target);
        if(!consent("Some game files are missing, changed or unexpected. Repair from this installer? The entire old folder will be kept as a backup."))return false;
        restoreFiles=true;
        return true;
    }
    // Never adopt, overwrite or recursively remove previous workspaces.
    static void SelectWorkspace(){
        string suffix=Guid.NewGuid().ToString("N").Substring(0,12);
        if(!Absent(Stage))Stage=Path.Combine(Parent,InstallName+".retry-"+suffix);
        if(!Absent(Failed))Failed=Path.Combine(Parent,InstallName+".failed-"+suffix);
        if(Backup!=null&&!Absent(Backup))Backup=Path.Combine(Parent,InstallName+".backup-"+suffix);
    }
    static string priorLocation,priorVersion;
    static readonly string[] Fields={"DisplayName","DisplayVersion","InstallLocation","UninstallString","DisplayIcon"};
    static string[] Values(string folder,string version){
        return new[]{"erafield Beta",version,folder,"\""+Path.Combine(folder,"uninstall.exe")+"\"",Path.Combine(folder,"erafield.exe")};
    }
    static string[] Snapshot(){
        using(var key=Registry.CurrentUser.OpenSubKey(RegistryKey)){
            if(key==null)return null;
            return Fields.Select(x=>key.GetValue(x,null,RegistryValueOptions.DoNotExpandEnvironmentNames) as string).ToArray();
        }
    }
    static bool Matches(string[] prior){
        var now=Snapshot();
        return prior==null?now==null:now!=null&&now.SequenceEqual(prior);
    }
    // Skip the location wizard only for an existing registered version.
    // Install still runs all custody checks and asks before repairing files.
    internal static string UpdateLocation(){
        var values=Snapshot();
        if(values==null||!KnownVersions.Contains(values[1])||String.IsNullOrEmpty(values[2])||
            !values.SequenceEqual(Values(values[2],values[1])))return null;
        try{
            ChooseTarget(values[2]);
            return Absent(Target)?null:Target;
        }catch(IOException){return null;}catch(UnauthorizedAccessException){return null;}
    }
    internal static string Suggested(){
        var value=Snapshot();
        return value==null?Target:value[2]??Target;
    }
    internal static string Destination(string folder){
        string path=Same(Path.GetFileName(folder),InstallName)?folder:Path.Combine(folder,InstallName);
        ChooseTarget(path);
        return path;
    }
    internal static string CurrentVersion {get{return Version;}}
    internal static string LaunchPath {get{return Path.Combine(Target,"erafield.exe");}}
    internal static string Source {get{return Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);}}
    static void MissingOrigin(string location){
        // A moved installation may have taken its parent directory with it.
        // Never follow a redirected ancestor or repair an unavailable drive.
        Require(location.Length>=4&&location[1]==':'&&location[2]=='\\'&&location.IndexOf(':',2)<0&&
            Same(Path.GetFullPath(location),location)&&Same(Path.GetFileName(location),InstallName),"Invalid previous location");
        var drive=new DriveInfo(Path.GetPathRoot(location));
        Require(drive.DriveType==DriveType.Fixed&&drive.IsReady,"Unavailable original drive");
        string dir=Path.GetDirectoryName(location);
        while(dir!=null&&Absent(dir))dir=Path.GetDirectoryName(dir);
        Require(dir!=null,"Missing original drive");
        Chain(dir);
        Require(Absent(location),"Original location still exists");
    }
    static void CheckRepair(){
        check=Refusal.Registration;
        if(priorLocation!=null){
            Require(Matches(Values(priorLocation,priorVersion)),"Original location or registration changed");
            MissingOrigin(priorLocation);
        }else Registration(null);
        if(adopt){
            check=Refusal.Files;
            Check(Target,Old,false);
        }else Require(Absent(Target),"New location occupied");
    }
    static bool OfferRepair(Func<string,bool> consent){
        var values=Snapshot();
        priorLocation=priorVersion=null;
        if(values!=null){
            string location=values[2],version=values[1];
            if(!KnownVersions.Contains(version)&&version!=Version)return false;
            if(String.IsNullOrEmpty(location)||!values.SequenceEqual(Values(location,version)))return false;
            MissingOrigin(location);
            priorLocation=location;priorVersion=version;
        }else if(Absent(Target))return false;
        adopt=!Absent(Target);
        if(adopt){
            // No names, timestamps or registry strings can stand in for the
            // complete signed predecessor inventory, including its uninstaller.
            bool found=false;
            foreach(string version in KnownVersions){
                if(priorVersion!=null&&version!=priorVersion)continue;
                SelectVersion(version);
                if(OldVersion!=version)continue;
                try{Check(Target,Old,false);found=true;break;}catch(IOException){}
            }
            if(!found)return false;
        }
        CheckRepair();
        if(!consent(adopt?"Setup verified this copy. Register it and upgrade it here?":"Windows still lists a missing copy. Install here and repair its registration? Moved files and saves stay untouched."))return false;
        repair=true;
        return true;
    }
    static void WriteValues(string[] values){
        using(var key=Registry.CurrentUser.CreateSubKey(RegistryKey)){
            for(int i=0;i<Fields.Length;i++)key.SetValue(Fields[i],values[i],RegistryValueKind.String);
        }
    }
    static void Register(string[] before){
        var after=Values(Target,Version);
        Require(Matches(before),"Registration changed");
        try{
            WriteValues(after);
            Registration(Version);
            Require(Matches(after),"Incomplete registration");
        }catch{
            if(before!=null)WriteValues(before);
            else using(var key=Registry.CurrentUser.OpenSubKey(RegistryKey,true)){
                if(key!=null)for(int i=0;i<Fields.Length;i++)
                    if(Same(key.GetValue(Fields[i]) as string,after[i]))key.DeleteValue(Fields[i],false);
                if(key!=null&&key.ValueCount==0&&key.SubKeyCount==0)Registry.CurrentUser.DeleteSubKey(RegistryKey,false);
            }
            throw;
        }
    }
    static bool Shortcut(string[] prior){
        try{
            string folder=Environment.GetFolderPath(Environment.SpecialFolder.Programs);
            Chain(folder);
            string file=Path.Combine(folder,"erafield Beta.lnk");
            bool exists=!Absent(file);
            if(exists&&(File.GetAttributes(file)&FileAttributes.ReparsePoint)!=0)return false;
            dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
            dynamic link=shell.CreateShortcut(file);
            if(exists&&!Same(link.TargetPath,LaunchPath)&&(prior==null||!Same(link.TargetPath,Path.Combine(prior[2],"erafield.exe"))))return false;
            link.TargetPath=LaunchPath;link.IconLocation=LaunchPath+",0";link.Arguments="";link.WorkingDirectory=Target;link.Save();
            return !Absent(file);
        }catch{return false;}
    }
    static void Extract(){
        CheckProfileParent(Stage);
        using(var input=Assembly.GetExecutingAssembly().GetManifestResourceStream("image.gz"))
        using(var data=new GZipStream(input,CompressionMode.Decompress)){
            byte[] buf=new byte[128*1024];
            foreach(var e in New.Concat(new[]{Uninstaller})){
                string path=Local(Stage,e.Rel),dir=Path.GetDirectoryName(path);
                Directory.CreateDirectory(dir);Chain(dir);
                using(var output=new FileStream(path,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
                    for(long left=e.Bytes;left>0;){
                        int n=data.Read(buf,0,(int)Math.Min(left,buf.Length));
                        Require(n>0,"Incomplete installer");
                        output.Write(buf,0,n);left-=n;
                    }
                }
            }
            Require(data.ReadByte()==-1,"Unexpected trailing files");
        }
    }
    internal static bool shortcutCreated;
    internal static int Install(string path,Func<string,bool> consent,Func<string> download,Action<int> progress){
        try{
            string folder=Source;
            // Electron can pass down the installed directory as the process
            // working directory. Release that Windows handle before any swap.
            Directory.SetCurrentDirectory(Source);
            ChooseTarget(path);
            if(Same(Source,Target)||Source.StartsWith(Target+"\\",StringComparison.OrdinalIgnoreCase))
                return (int)Refusal.Swap;
            var prior=Snapshot();
            if(prior!=null&&Same(prior[2],Target)&&prior[1]==Version){
                OldVersion=Version;
                Old=New.Concat(new[]{Uninstaller}).ToArray();
                Backup=Path.Combine(Parent,InstallName+".backup-"+Guid.NewGuid().ToString("N").Substring(0,12));
            }
            SelectPredecessor();
            SelectWorkspace();
            progress(0);
            try{Preflight(false,folder);}
            catch(Exception e){
                int code=RefusalCode(e);
                if((code==12&&consent!=null&&OfferRepair(consent))||
                   (code==13&&OfferFileRepair(prior,consent))){
                    try{Preflight(false,folder);}catch(Exception retry){code=RefusalCode(retry);if(code!=16)return code;}
                }else if(code!=16)return code;
            }
            // Only a missing/incomplete source may request the network. E12,
            // profile ownership errors and unsafe directory trees stop first.
            if(check==Refusal.Parts&&download!=null&&!CompleteLocalParts(folder)){
                folder=download();
                Preflight(false,folder);
            }
            Require(Matches(prior),"Registration changed");
            if(OldVersion==Version&&!restoreFiles&&!repair&&check!=Refusal.Parts)return (int)Refusal.Current;
            check=Refusal.Storage;
            if(new DriveInfo(Path.GetPathRoot(Target)).AvailableFreeSpace<New.Sum(e=>e.Bytes)+Uninstaller.Bytes)
                return (int)Refusal.DiskFull;
            progress(1);
            Begin(folder);
            check=Refusal.Files;
            ReleaseParts(folder);
            progress(2);Extract();
            progress(3);
            bool existing=!Absent(Target);
            Require(Matches(prior),"Registration changed");
            Apply();
            try{
                progress(4);check=Refusal.Registration;
                Register(prior);
            }catch{
                Check(Target,New,true);
                Require(Absent(Failed),"Rollback conflict");
                if(existing)CheckPrior(Backup);
                Directory.Move(Target,Failed);
                if(existing)Directory.Move(Backup,Target);
                throw;
            }
            shortcutCreated=Shortcut(prior);
            return 0;
        }catch(OperationCanceledException){return 1;}
        catch(DownloadException){return 22;}
        catch(Exception e){return RefusalCode(e);}
    }
}
