using System;
using System.IO;
using System.Linq;

internal static partial class VerifyInstall {
    // All staging, backup and rollback paths stay on the selected volume.
    // Accept only a dedicated beta child of an existing local directory.
    static void ChooseTarget(string path){
        check=Refusal.Location;
        Require(!String.IsNullOrWhiteSpace(path)&&path.Length<180&&path.Length>=4&&path[1]==':'&&path[2]=='\\'&&
            path.IndexOf(':',2)<0&&path.IndexOf('/')<0&&Same(Path.GetFullPath(path),path)&&
            Same(Path.GetFileName(path),InstallName),"Use a dedicated beta folder");
        var drive=new DriveInfo(Path.GetPathRoot(path));
        Require(drive.DriveType==DriveType.Fixed&&drive.DriveFormat=="NTFS","Use a local NTFS drive");
        string dir=Path.GetDirectoryName(path);
        Require(!dir.Split('\\').Any(s=>s.EndsWith(".")||s.EndsWith(" ")||Same(s,InstallName)||s.StartsWith(InstallName+".",StringComparison.OrdinalIgnoreCase)),"Invalid directory");
        if(Same(dir,DefaultParent)&&Absent(dir))Chain(Path.GetDirectoryName(dir));
        else Chain(dir);
        foreach(var root in new[]{Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"erafield-beta-map-downloads"),GeoCache,Path.GetDirectoryName(Profile),Environment.GetFolderPath(Environment.SpecialFolder.Windows),
            Path.Combine(DefaultParent,"erafield")})
            Require(!Same(root,path)&&!path.StartsWith(root+"\\",StringComparison.OrdinalIgnoreCase),"Reserved path");
        foreach(var entry in New)Require(Path.Combine(dir,StageName,entry.Rel).Length<255,"Path too long");
        Parent=dir;
        Target=path;
        Stage=Path.Combine(dir,StageName);
        Failed=Path.Combine(dir,FailedName);
        Backup=BackupName==null?null:Path.Combine(dir,BackupName);
    }
}
