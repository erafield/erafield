using System;
using System.IO;
using System.Diagnostics;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Media;

internal sealed partial class AtlasSetup {
    string destination;
    CancellationTokenSource cancel;
    int result=1;
    static bool restart;

    TextBlock Copy(string label,double y,double size=17,string color=Muted){
        var field=Text(pane,label,16,y,size,color);
        field.TextWrapping=TextWrapping.Wrap;field.Width=394;
        return field;
    }
    void TitleLine(string text){
        Text(pane,text,13,16,43,Paper).FontFamily=new FontFamily("Georgia");
    }
    Button Secondary(string label,double y,Action action){
        var b=ActionButton(pane,label,label,16,y,false,action);
        b.Width=394;b.Height=41;b.FontSize=17;b.Foreground=Paint(Gold);
        return b;
    }
    void Welcome(){
        pane.Children.Clear();
        Heading("Introduction");
        Copy("Close erafield before installing.",193,19,Paper);
        Copy("Setup reuses verified maps. A fresh install needs GitHub access and a "+(VerifyInstall.MapBytes/1e9).ToString("0.00")+" GB map download.",230);
        ActionButton(pane,"Continue","Choose installation folder",16,324,true,LocationPage);
        Copy("Windows x64     ·     Saves and settings preserved",403,16);
    }
    void LocationPage(){
        pane.Children.Clear();TitleLine("Install location");
        if(destination==null)destination=VerifyInstall.Suggested();
        Copy("Game files",95,18,Paper);
        var path=Copy(destination,126);
        path.MaxHeight=70;path.TextTrimming=TextTrimming.CharacterEllipsis;path.ToolTip=destination;
        var hint=Copy("Existing installations update in place. Your saves and map cache stay in your Windows profile.",254,16);
        Secondary("Choose another folder",205,delegate{
            using(var chooser=new System.Windows.Forms.FolderBrowserDialog()){
                chooser.Description="Choose a local folder. Setup adds an erafield-beta subfolder.";
                if(chooser.ShowDialog()!=System.Windows.Forms.DialogResult.OK)return;
                try{
                    destination=VerifyInstall.Destination(chooser.SelectedPath);
                    LocationPage();
                }catch{hint.Text="Choose a shorter local folder on an NTFS drive, outside other installations.";hint.Foreground=Paint(Gold);}
            }
        });
        ActionButton(pane,"Install erafield","Install erafield",16,324,true,StartInstall);
        Secondary("Back",397,Welcome);
    }
    void ShowPhase(int phase){
        cancel=null;
        closeButton.IsEnabled=false;
        pane.Children.Clear();
        Heading("Installing");
        Copy(Steps[phase],214,18,Paper);Text(pane,(phase+1)+" / 5",358,214,17,Gold);
        Track((phase+1)/5.0);
        Copy(phase<2?"Checking the maps can take a few minutes.":"Keep Setup open until installation finishes.",297);
    }
    void Track(double fraction){
        Place(pane,new Border{Width=394,Height=6,Background=Paint("#28484C"),CornerRadius=new CornerRadius(3)},16,266);
        bar=Place(pane,new Border{Width=394*fraction,Height=6,Background=Paint(Gold),CornerRadius=new CornerRadius(3)},16,266);
    }
    void ShowCode(string code){
        pane.Children.Clear();
        if(code==null){TitleLine("Preparing maps");Copy("Checking release files…",119);return;}
        TitleLine("Connect GitHub");
        Copy("Private beta maps require access to the repository. Enter this code at github.com/login/device.",95);
        var field=Place(pane,new TextBox{Text=code,IsReadOnly=true,FontSize=30,Width=394,TextAlignment=TextAlignment.Center,
            Background=Paint(Sea),Foreground=Paint(Gold),BorderThickness=new Thickness(0)},16,173);
        AutomationProperties.SetName(field,"GitHub device code");
        Secondary("Copy code",225,delegate{try{Clipboard.SetText(code);}catch{field.SelectAll();field.Focus();}});
        Copy("Waiting for authorization…",278);
        ActionButton(pane,"Open GitHub","Open GitHub",16,324,true,delegate{
            try{Process.Start(new ProcessStartInfo("https://github.com/login/device"){UseShellExecute=true});}
            catch{field.SelectAll();field.Focus();}
        });
        Secondary("Cancel",395,delegate{cancel.Cancel();});
    }
    string Maps(){
        var stop=new CancellationTokenSource();
        Dispatcher.Invoke(new Action(delegate{
            cancel=stop;closeButton.IsEnabled=true;pane.Children.Clear();
            TitleLine("Download maps");Copy("Checking GitHub for verified map files…",120);
            Secondary("Cancel",324,delegate{stop.Cancel();});
        }));
        var time=new Stopwatch();
        long first=-1,last=0;
        try{
            return VerifyInstall.FetchMaps(stop.Token,
                code=>Dispatcher.Invoke(new Action(delegate{ShowCode(code);})),
                delegate(long done,long total){
                    if(first>=0&&time.ElapsedMilliseconds-last<180&&done!=total)return;
                    last=time.ElapsedMilliseconds;
                    Dispatcher.Invoke(new Action(delegate{
                        if(first<0){
                            pane.Children.Clear();TitleLine("Downloading maps");first=done;time.Start();
                            status=Copy("",120,21,Paper);hint=Copy("",170,17);Track(0);
                            Secondary("Pause and close",323,delegate{stop.Cancel();});
                            Copy("Reopen Setup to resume the download.",390,16);
                        }
                        double rate=(done-first)/Math.Max(1,time.Elapsed.TotalSeconds);
                        status.Text=String.Format("{0:0.00} of {1:0.00} GB   ·   {2:0}%",done/1e9,total/1e9,100.0*done/total);
                        hint.Text=done==total?"Verifying map files…":rate<1?"Preparing download…":
                            String.Format("{0:0.0} MB/s   ·   about {1:0} min left",rate/1e6,Math.Max(1,Math.Ceiling((total-done)/rate/60)));
                        bar.Width=394.0*done/total;
                    }));
                });
        }finally{
            Dispatcher.Invoke(new Action(delegate{cancel=null;closeButton.IsEnabled=false;}));
            stop.Dispose();
        }
    }
    bool Consent(string text){
        var answer=new TaskCompletionSource<bool>();
        Dispatcher.Invoke(new Action(delegate{
            pane.Children.Clear();TitleLine("Repair installation");
            Copy(text,110,18,Paper);
            var path=Copy(destination,232,15);path.MaxHeight=62;path.TextTrimming=TextTrimming.CharacterEllipsis;path.ToolTip=destination;
            ActionButton(pane,"Repair","Repair installation",16,324,true,delegate{answer.TrySetResult(true);});
            Secondary("Cancel",397,delegate{answer.TrySetResult(false);}).Focus();
        }));
        return answer.Task.GetAwaiter().GetResult();
    }
    async void StartInstall(){
        if(working)return;
        working=true;
        result=await Task.Run(()=>VerifyInstall.Install(destination,Consent,Maps,i=>Dispatcher.Invoke(new Action(delegate{ShowPhase(i);}))));
        working=false;closeButton.IsEnabled=true;
        if(result==1){Close();return;}
        pane.Children.Clear();
        bool ok=result==0;
        if(ok&&restart){Close();return;}
        TitleLine(ok?"Ready to play":result==20?"Already installed":result==22?"Download stopped":"Setup stopped");
        string details=ok?(VerifyInstall.shortcutCreated?"Open erafield Beta from the Start menu to play.":"Open erafield.exe in your installation folder.") :
            result==22?"E22  Check your internet connection and private beta access. Reopen Setup to resume verified downloads.":
            result>=10&&result<=21?StopMessage(Signals[result-1]):StopMessage("refused");
        if(result==23)details="E23  Windows could not replace the game folder. Close erafield and any windows using that folder, then reopen Setup from Downloads.";
        if(result==12)details="E12  Windows could not match this folder to a supported installation. Keep your files. Reopen Setup and select the parent of the original erafield-beta folder.";
        Copy(details,111,18);
        ActionButton(pane,ok?"Finish":"Close","Close setup",16,324,true,Close).Focus();
    }
    // Only the hosted smoke harness requests diagnostics. No paths or installer inputs.
    static void TracePhase(int phase){
        string[] names={"preflight","prepare","extract","verify and swap","register"};
        try{Console.Error.WriteLine("Windows setup phase: "+names[phase]);}
        catch(System.IO.IOException){ /* Losing the log sink must not stop installation. */ }
    }
    [STAThread]
    static int Main(string[] args){
        bool silent=args.Length==1&&args[0]=="/S";
        restart=args.Length==1&&args[0]=="/ERAFIELDUPDATE";
        if(args.Length!=0&&!silent&&!restart)return 2;
        try{
            bool mine;
            using(var guard=new Mutex(true,@"Local\erafield.beta.setup",out mine)){
                if(!mine){if(!silent)MessageBox.Show("Setup is already running.","erafield Beta");return 10;}
                if(silent){
                    bool trace=Environment.GetEnvironmentVariable("ERAFIELD_SETUP_TRACE")=="1";
                    return VerifyInstall.Install(VerifyInstall.Suggested(),null,null,i=>{if(trace)TracePhase(i);});
                }
                var win=new AtlasSetup(0,PickCity(),true,VerifyInstall.CurrentVersion);
                if(restart){
                    win.destination=VerifyInstall.UpdateLocation();
                    if(win.destination!=null)win.ContentRendered+=delegate{win.StartInstall();};
                }
                win.ShowDialog();
                if(win.result==0&&restart){
                    string exe=VerifyInstall.LaunchPath;
                    Process.Start(new ProcessStartInfo(exe){UseShellExecute=false,WorkingDirectory=Path.GetDirectoryName(exe)});
                }
                return win.result;
            }
        }catch{if(!silent)MessageBox.Show("Setup could not continue. Keep your files and contact support.","erafield Beta");return 2;}
    }
}
