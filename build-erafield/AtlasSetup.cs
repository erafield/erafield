// Shared artwork and controls. Hosted Windows beta builds run the setup
// controller in this process. Legacy builds use a separate presentation host.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.IO.MemoryMappedFiles;
using System.Reflection;
using System.Security.Cryptography;
using System.Threading;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using System.Xml.Linq;

internal sealed partial class AtlasSetup : Window {
    const string Paper="#F3EAD4", Gold="#DEB96F", Sea="#0C2024", Muted="#B2C4BF";
    // Silent installation must not depend on presentation resources.
    static readonly Lazy<string[][]> Roster = new Lazy<string[][]>(ReadCities);
    static string[][] Cities { get { return Roster.Value; } }
    static string[][] ReadCities(){
        // The build validates the embedded UTF-8 roster before compiling.
        var rows=new List<string[]>();
        using(var reader=new StreamReader(Resource("cities.txt"))){
            string line;
            while((line=reader.ReadLine())!=null){
                var row=line.Split('|');
                if(row.Length!=3)throw new InvalidDataException("Invalid city artwork");
                rows.Add(row);
            }
        }
        if(rows.Count<1||rows.Count>256)throw new InvalidDataException("Invalid city count");
        return rows.ToArray();
    }
    static readonly string[] Signals = {"accept","maps","copy","apply","register","done","refused","failed","registration",
        "blockedRunning",
        "blockedWorkspace",
        "blockedRegistration",
        "blockedFiles",
        "blockedProfile",
        "blockedCache",
        "blockedParts",
        "blockedStorage",
        "blockedMapDigest",
        "blockedLocation",
        "blockedCurrent",
        "blockedDiskFull"};
    static readonly string[] Steps = {
        "Checking the installation and maps", "Preparing verified maps",
        "Installing game files", "Verifying and applying game files", "Checking the installed game"
    };
#if !ATLAS_BOOTSTRAP
    readonly EventWaitHandle[] events = new EventWaitHandle[Signals.Length];
    readonly Process parent;
#endif
    readonly Canvas page=new Canvas { Width=1120, Height=700, Background=Paint(Sea) };
    readonly Canvas pane=new Canvas { Width=510, Height=465 };
    readonly DispatcherTimer timer=new DispatcherTimer { Interval=TimeSpan.FromMilliseconds(125) };
    readonly bool beta;
    Button closeButton;
    TextBlock status, hint;
    Border bar;
#if !ATLAS_BOOTSTRAP
    TextBlock stage;
    int step=-1;
#endif
    bool working;

    static int PickCity(){
        // Reject the incomplete last group so every city is equally likely.
        int limit=256-256%Cities.Length;
        byte[] b=new byte[1];
        using(var rng=RandomNumberGenerator.Create()){
            do { rng.GetBytes(b); } while(b[0]>=limit);
        }
        return b[0]%Cities.Length;
    }
    static Stream Resource(string name){
        return Assembly.GetExecutingAssembly().GetManifestResourceStream(name);
    }
    static readonly Dictionary<string,SolidColorBrush> colors=new Dictionary<string,SolidColorBrush>();
    static SolidColorBrush Paint(string hex){
        if(hex==null||hex=="none")return null;
        SolidColorBrush brush;
        if(!colors.TryGetValue(hex,out brush)){
            brush=new SolidColorBrush((Color)ColorConverter.ConvertFromString(hex));
            brush.Freeze();
            colors.Add(hex,brush);
        }
        return brush;
    }
    static double Num(XElement el,string name,double fallback=0){
        return (double?)el.Attribute(name)??fallback;
    }
    // Read only the small SVG vocabulary in the compiled artwork. No external
    // resources, script, markup extensions or user-supplied drawing files.
    static void Draw(DrawingContext dc,XElement el,Geometry crop){
        string kind=el.Name.LocalName;
        if(kind=="defs")return;
        if(kind=="g"){
            string t=(string)el.Attribute("transform");
            bool clip=el.Attribute("clip-path")!=null;
            if(clip)dc.PushClip(crop);
            if(t!=null){
                var values=t.Replace("translate(","").Replace(") scale("," ").TrimEnd(')').Split(' ');
                var n=Array.ConvertAll(values,x=>double.Parse(x,CultureInfo.InvariantCulture));
                dc.PushTransform(new MatrixTransform(n[2],0,0,n.Length==4?n[3]:n[2],n[0],n[1]));
            }
            foreach(var child in el.Elements())Draw(dc,child,crop);
            if(t!=null)dc.Pop();
            if(clip)dc.Pop();
            return;
        }
        var brush=Paint((string)el.Attribute("fill"));
        var stroke=Paint((string)el.Attribute("stroke"));
        var pen=stroke==null?null:new Pen(stroke,Num(el,"stroke-width",1)){
            StartLineCap=PenLineCap.Round,EndLineCap=PenLineCap.Round,LineJoin=PenLineJoin.Round
        };
        double opacity=Num(el,"opacity",1);
        if(opacity!=1)dc.PushOpacity(opacity);
        switch(kind){
            case "circle":
                dc.DrawEllipse(brush,pen,new Point(Num(el,"cx"),Num(el,"cy")),Num(el,"r"),Num(el,"r"));
                break;
            case "rect":
                dc.DrawRectangle(brush,pen,new Rect(Num(el,"x"),Num(el,"y"),Num(el,"width"),Num(el,"height")));
                break;
            case "path":
                var geometry=Geometry.Parse("F1 "+(string)el.Attribute("d"));
                dc.DrawGeometry(brush,pen,geometry);
                break;
            default: throw new InvalidDataException("Unknown setup artwork");
        }
        if(opacity!=1)dc.Pop();
    }
    static Image Plate(string name){
        XElement svg;
        using(var input=Resource(name+".svg"))svg=XElement.Load(input);
        var box=Array.ConvertAll(((string)svg.Attribute("viewBox")).Split(' '),x=>double.Parse(x,CultureInfo.InvariantCulture));
        XNamespace ns=svg.Name.Namespace;
        var mask=svg.Element(ns+"defs");
        var crop=mask==null?null:Geometry.Parse((string)mask.Element(ns+"clipPath").Element(ns+"path").Attribute("d"));
        var drawing=new DrawingGroup();
        using(var dc=drawing.Open()){
            var frame=new Rect(box[0],box[1],box[2],box[3]);
            dc.DrawRectangle(Brushes.Transparent,null,frame);
            dc.PushClip(new RectangleGeometry(frame));
            foreach(var el in svg.Elements())Draw(dc,el,crop);
            dc.Pop();
        }
        drawing.Freeze();
        return new Image{Source=new DrawingImage(drawing),Width=box[2],Height=box[3],Stretch=Stretch.Fill,IsHitTestVisible=false};
    }
    static T Place<T>(Canvas c,T item,double x,double y) where T:FrameworkElement {
        Canvas.SetLeft(item,x);Canvas.SetTop(item,y);c.Children.Add(item);return item;
    }
    static TextBlock Text(Canvas c,string value,double x,double y,double size,string color=Paper,bool bold=false){
        return Place(c,new TextBlock{Text=value,FontSize=size,Foreground=Paint(color),
            FontWeight=bold?FontWeights.SemiBold:FontWeights.Normal},x,y);
    }
    static Button ActionButton(Canvas c,string caption,string label,double x,double y,bool primary,Action action){
        var b=new Button{Width=primary?394:50,Height=primary?62:46,Background=primary?Paint(Gold):Brushes.Transparent,
            Foreground=Paint(primary?Sea:Muted),FontSize=primary?20:22,FontWeight=FontWeights.SemiBold,
            Cursor=Cursors.Hand,Content=caption};
        var box=new FrameworkElementFactory(typeof(Border));
        box.SetValue(Border.BackgroundProperty,new TemplateBindingExtension(BackgroundProperty));
        box.SetValue(Border.CornerRadiusProperty,new CornerRadius(5));
        var text=new FrameworkElementFactory(typeof(ContentPresenter));
        text.SetValue(HorizontalAlignmentProperty,primary?HorizontalAlignment.Left:HorizontalAlignment.Center);
        text.SetValue(VerticalAlignmentProperty,VerticalAlignment.Center);
        if(primary)text.SetValue(MarginProperty,new Thickness(30,0,0,0));
        box.AppendChild(text);
        b.Template=new ControlTemplate(typeof(Button)){VisualTree=box};
        b.MouseEnter+=delegate{b.Background=Paint(primary?"#F2CE87":"#233D40");};
        b.MouseLeave+=delegate{b.Background=primary?Paint(Gold):Brushes.Transparent;};
        AutomationProperties.SetName(b,label);
        b.Click+=delegate{action();};
        Place(c,b,x,y);
        if(primary){
            b.IsDefault=true;
            var arrow=Text(c,"⟶",x+329,y+14,29,Sea);
            arrow.FontFamily=new FontFamily("Cambria Math");arrow.IsHitTestVisible=false;
        }
        return b;
    }
    void Heading(string name){Place(pane,Plate(name),0,0);}
#if !ATLAS_BOOTSTRAP
    void Welcome(){
        Heading("Introduction");
        Place(pane,new Border{Background=Paint(Gold),Width=178,Height=1,Opacity=.65},16,187);
        var diamond=Text(pane,"✦",96,175,16,Gold);diamond.Background=Paint(Sea);diamond.Padding=new Thickness(3,0,3,0);
        Text(pane,"Close erafield before installing.",16,221,19,Muted);
        Text(pane,beta?"Keep all .part files beside Setup for a first install.":"Setup downloads missing maps (up to 3.4 GB).",16,251,18,Muted);
        ActionButton(pane,"Install erafield","Install erafield",16,324,true,StartInstall);
        Text(pane,"Windows x64     ·     Saves and settings preserved",16,403,16,"#9DB8B3");
    }
    MemoryMappedFile display;
    MemoryMappedViewAccessor progress;
    void OpenProgress(){
        // Silent installs have no window. The verifier may always proceed without a display.
        try{
            string folder=new DirectoryInfo(AppDomain.CurrentDomain.BaseDirectory).Name;
            display=MemoryMappedFile.CreateNew(@"Local\erafield.maps."+folder,4);
            Closed+=delegate{if(progress!=null)progress.Dispose();display.Dispose();};
            progress=display.CreateViewAccessor(0,4);
        }catch(IOException){}catch(UnauthorizedAccessException){}
    }
    void StartInstall(){
        if(working||step!=-1)return;
        working=true;closeButton.IsEnabled=false;closeButton.Opacity=.32;
        pane.Children.Clear();Heading("Installing");
        status=Text(pane,"",16,219,19);stage=Text(pane,"",360,219,18,Gold);
        Place(pane,new Border{Width=394,Height=6,Background=Paint("#28484C"),CornerRadius=new CornerRadius(3)},16,266);
        bar=Place(pane,new Border{Height=6,Background=Paint(Gold),CornerRadius=new CornerRadius(3)},16,266);
        hint=Text(pane,"",16,300,17,Muted);
        if(SystemParameters.ClientAreaAnimation){
            var pulse=new System.Windows.Media.Animation.DoubleAnimation(1,.55,TimeSpan.FromSeconds(1.1)){
                AutoReverse=true,RepeatBehavior=System.Windows.Media.Animation.RepeatBehavior.Forever
            };
            bar.BeginAnimation(OpacityProperty,pulse);
        }
        ShowStep(0);
        if(!beta)OpenProgress();
        events[0].Set();
    }
    void ShowStep(int current){
        step=current;status.Text=Steps[step];stage.Text=(step+1)+" / 5";
        bar.Width=394*(step+(!beta&&step==1?0:1))/5.0;
        hint.Text=!beta&&step==1?"Downloading and verifying missing maps.":step<2?"Checking the maps can take a few minutes.":"Keep Setup open until installation finishes.";
    }
#endif
    static string StopMessage(string signal){
        switch(signal){
            case "blockedRunning": return "E10  Close erafield and wait for it to exit. If it is already closed, restart Windows and try again.";
            case "blockedWorkspace": return "E11  Setup found a previous backup or unfinished installation. Keep those files and contact support.";
            case "blockedRegistration": return "E12  The installed version or location does not match this update. Check your version in Windows Installed apps.";
            case "blockedFiles": return "E13  The installed game files differ from the expected build. Keep the installation intact and contact support.";
            case "blockedProfile": return "E14  Setup could not verify the game profile. Use the Windows account you normally play on. Keep your saves.";
            case "blockedCache": return "E15  Setup could not verify the existing maps. Keep the map cache and contact support.";
            case "blockedParts": return "E16  Check your connection and reopen Setup to resume. For offline setup, keep all matching .part files beside Setup.";
            case "blockedStorage": return "E17  Setup could not prepare the map cache. Check free space and write access on your Windows drive.";
            case "blockedMapDigest": return "E18  The combined maps failed verification. Check that every .part file came from this release.";
            case "blockedLocation": return "E19  Setup could not prepare the install folder. Check free space and access for your Windows account.";
            case "blockedCurrent": return "E20  This version is already installed. Open erafield from the Start menu.";
            case "blockedDiskFull": return "E21  Windows reported that the drive is full. Free up space and try again.";
            case "refused": return "E02  Setup could not run its checks. Contact support with this code.";
            case "registration": return "Setup could not verify registration or the shortcut.";
            default: return "Setup could not finish. Check your installation.";
        }
    }
#if !ATLAS_BOOTSTRAP
    void Finish(int result){
        timer.Stop();bar.BeginAnimation(OpacityProperty,null);working=false;closeButton.IsEnabled=true;closeButton.Opacity=1;
        pane.Children.Clear();
        bool ok=result==5;
        Text(pane,ok?"Ready to play":Signals[result]=="blockedCurrent"?"Already installed":"Setup stopped",13,18,52,ok?Paper:Gold).FontFamily=new FontFamily("Georgia");
        string message=ok?"Open erafield"+(beta?" Beta":"")+" from the Start menu to play.":
          StopMessage(Signals[result]);
        var details=Text(pane,message,16,132,18,Muted);
        details.Width=394;
        details.TextWrapping=TextWrapping.Wrap;
        ActionButton(pane,ok?"Finish":"Close","Close setup",16,324,true,Close).Focus();
    }
    void Tick(object sender,EventArgs args){
        if(parent.HasExited){working=false;Close();return;}
        if(!working)return;
        for(int i=1;i<events.Length;i++){
            if(!events[i].WaitOne(0))continue;
            if(i>=5){Finish(i);return;}
            if(i>step)ShowStep(i);
        }
        if(step==1&&progress!=null){
            int percent=progress.ReadInt32(0)-1;
            if(percent<0||percent>100)return;
            bar.Width=394*(1+percent/100.0)/5.0;
            hint.Text=percent==100?"Verifying maps. Keep Setup open.":
                "Downloading maps ("+percent+"%). Keep Setup open.";
        }
    }
#endif
    AtlasSetup(int parentId,int city,bool isBeta,string version){
#if !ATLAS_BOOTSTRAP
        parent=Process.GetProcessById(parentId);
        for(int i=0;i<Signals.Length;i++)
            events[i]=EventWaitHandle.OpenExisting(@"Local\erafield.setup."+parentId+"."+Signals[i]);
#endif
        beta=isBeta;
        Title=beta?"erafield Beta Setup":"erafield Setup";
        WindowStyle=WindowStyle.None;ResizeMode=ResizeMode.CanMinimize;
        WindowStartupLocation=WindowStartupLocation.CenterScreen;Background=Paint(Sea);
        FontFamily=new FontFamily("Segoe UI");
        double scale=Math.Min(1,Math.Min(SystemParameters.WorkArea.Width/1160,SystemParameters.WorkArea.Height/740));
        Width=1120*scale;Height=700*scale;
        Content=new Border{BorderBrush=Paint("#426063"),BorderThickness=new Thickness(1),
            Child=new Viewbox{Child=page,Stretch=Stretch.Uniform}};
        page.MouseLeftButtonDown+=delegate(object sender,MouseButtonEventArgs e){
            if(e.GetPosition(page).Y<65&&e.LeftButton==MouseButtonState.Pressed)DragMove();
        };
        var logo=new BitmapImage();
        using(var input=Resource("logo.png")){
            logo.BeginInit();logo.CacheOption=BitmapCacheOption.OnLoad;logo.StreamSource=input;logo.EndInit();
        }
        Icon=logo;
        Place(page,new Image{Source=logo,Width=62,Height=62},73,64);
        Text(page,"erafield",144,68,34,Paper,true);
        if(beta){
            Place(page,new Border{BorderBrush=Paint("#937F52"),BorderThickness=new Thickness(1),
                CornerRadius=new CornerRadius(3),Width=60,Height=24},274,83);
            Text(page,"B E T A",285,86,12,Gold,true);
        }
        Place(page,Plate(Cities[city][0]),555,48);
        var cityLabel=Text(page,Cities[city][1]+"    ·    "+Cities[city][2].Replace("'","′"),555,643,14,"#D0B376",true);
        cityLabel.Width=510;cityLabel.TextAlignment=TextAlignment.Center;
        Text(page,"v"+version,81,635,14,"#88A4A0");
        Place(page,pane,65,160);
        ActionButton(page,"−","Minimize",1014,8,false,delegate{WindowState=WindowState.Minimized;});
        closeButton=ActionButton(page,"×","Close",1064,8,false,Close);
#if ATLAS_BOOTSTRAP
        Closing+=delegate(object sender,System.ComponentModel.CancelEventArgs e){if(working){e.Cancel=true;if(cancel!=null)cancel.Cancel();}};
        PreviewKeyDown+=delegate(object sender,KeyEventArgs e){if(e.Key==Key.Escape&&!working)Close();};
        Welcome();
#else
        Closing+=delegate(object sender,System.ComponentModel.CancelEventArgs e){e.Cancel=working&&!parent.HasExited;};
        PreviewKeyDown+=delegate(object sender,KeyEventArgs e){if(e.Key==Key.Escape&&!working)Close();};
        Welcome();
        timer.Tick+=Tick;timer.Start();
#endif
    }
#if !ATLAS_BOOTSTRAP
    [STAThread]
    static int Main(string[] args){
        try{
            if(args.Length!=3||(args[1]!="beta"&&args[1]!="stable"))return 2;
            var shell=new AtlasSetup(int.Parse(args[0],CultureInfo.InvariantCulture),PickCity(),args[1]=="beta",args[2]);
            shell.ShowDialog();
            return 0;
        }catch(Exception e){Console.Error.WriteLine(e.Message);return 2;}
    }
#endif
}
