// Read-only replacement for the PowerShell profile ACL probe.
// No writes, network, child processes, credential reads or privilege changes.
using System;
using System.IO;
using System.Text;
using System.Linq;
using System.Collections.Generic;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Web.Script.Serialization;

internal static class VerifyProfileAcl {
 static void Require(bool value) { if (!value) throw new InvalidDataException(); }
 static int Main(string[] args) {
  try {
   Require(args.Length == 0);
   Console.InputEncoding = new UTF8Encoding(false, true);
   Console.OutputEncoding = new UTF8Encoding(false, true);
   var text = Console.In.ReadToEnd();
   Require(text.Length > 0 && text.Length <= 16384);
   var parser = new JavaScriptSerializer { MaxJsonLength = 16384, RecursionLimit = 8 };
   var query = parser.DeserializeObject(text) as Dictionary<string, object>;
   Require(query != null && query.Count == 2 && query.ContainsKey("appData") && query.ContainsKey("paths"));
   var root = query["appData"] as string;
   var paths = query["paths"] as object[];
   Require(root != null && Path.IsPathRooted(root) && Path.GetFullPath(root) == root &&
    paths != null && paths.Length >= 1 && paths.Length <= 32 && (paths[0] as string) == root);
   var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
   using (var identity = WindowsIdentity.GetCurrent()) {
    var owner = identity.User;
    var system = new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null);
    Require(owner != null && !owner.Equals(system));
    foreach (var item in paths) {
     var p = item as string;
     Require(p != null && Path.IsPathRooted(p) && Path.GetFullPath(p) == p &&
      (p == root || p.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) && seen.Add(p));
     var attrs = File.GetAttributes(p);
     Require((attrs & FileAttributes.ReparsePoint) == 0);
     bool dir = (attrs & FileAttributes.Directory) != 0;
     FileSystemSecurity acl = dir ? (FileSystemSecurity)Directory.GetAccessControl(p) : File.GetAccessControl(p);
     Require(acl.AreAccessRulesCanonical && owner.Equals(acl.GetOwner(typeof(SecurityIdentifier))));
     if (p == root) Require(dir && acl.AreAccessRulesProtected);
     var rules = acl.GetAccessRules(true, true, typeof(SecurityIdentifier)).Cast<FileSystemAccessRule>().ToArray();
     Require(rules.Length == 2 && rules.Count(r => owner.Equals(r.IdentityReference)) == 1 &&
      rules.Count(r => system.Equals(r.IdentityReference)) == 1);
     foreach (var rule in rules) {
      Require(rule.AccessControlType == AccessControlType.Allow && rule.FileSystemRights == FileSystemRights.FullControl &&
       rule.PropagationFlags == PropagationFlags.None);
      if (dir) Require(rule.InheritanceFlags == (InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit));
     }
    }
   }
   Console.Write("ERAFIELD_PRIVATE_ACL_OK");
   return 0;
  } catch { return 2; }
 }
}
