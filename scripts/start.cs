// The small program that the shortcuts start in Windows (ADR-0018). It shows at once that the app is starting, lets Windows
// fetch the files of the app in one go, starts the app beside it and goes away when its window is there.
// EquilibriumStart.exe starts Equilibrium.exe with the same arguments. Compiled by `platform-windows.ts`.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

static class Native
{
    public delegate bool OnWindow(IntPtr window, IntPtr more);

    [StructLayout(LayoutKind.Sequential)]
    public struct Range { public IntPtr Place; public UIntPtr Size; }

    [DllImport("user32")] public static extern bool EnumWindows(OnWindow each, IntPtr more);
    [DllImport("user32")] public static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32")] public static extern int GetWindowTextLength(IntPtr window);
    [DllImport("user32")] public static extern uint GetWindowThreadProcessId(IntPtr window, out int process);
    [DllImport("user32")] public static extern bool SetProcessDPIAware();
    [DllImport("user32")] public static extern bool AllowSetForegroundWindow(int process);
    [DllImport("user32")] public static extern bool SystemParametersInfo(int what, int more, out bool value, int how);
    [DllImport("dwmapi")] public static extern int DwmSetWindowAttribute(IntPtr window, int what, ref int value, int size);
    [DllImport("kernel32")] public static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32")] public static extern IntPtr OpenProcess(int rights, bool inherit, int process);
    [DllImport("kernel32")] public static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32", CharSet = CharSet.Unicode)]
    public static extern bool QueryFullProcessImageName(IntPtr process, int how, StringBuilder name, ref int size);
    [DllImport("kernel32", CharSet = CharSet.Unicode)]
    public static extern IntPtr CreateFileMapping(Microsoft.Win32.SafeHandles.SafeFileHandle file, IntPtr security, int how,
        int high, int low, string name);
    [DllImport("kernel32")]
    public static extern IntPtr MapViewOfFile(IntPtr section, int how, int high, int low, UIntPtr size);
    [DllImport("kernel32")] public static extern bool UnmapViewOfFile(IntPtr view);
    [DllImport("kernel32")]
    public static extern bool PrefetchVirtualMemory(IntPtr process, UIntPtr count, ref Range range, int how);
}

/// The files that every start needs. From a hard disk they come several times quicker in one go than as they are asked for.
static class Files
{
    const int ReadOnly = 2, AsProgram = 0x1000000, ToRead = 4;

    public static void Fetch(string program)
    {
        var folder = Path.GetDirectoryName(program);
        var code = Path.Combine(folder, "resources", "app", "out");
        // Windows keeps a program that runs apart from the same file as plain bytes, so reading those would not help.
        foreach (var file in new[] { program, Path.Combine(folder, "ffmpeg.dll") }) Attempt(() => Map(file));
        foreach (var names in new[] { "*.pak", "icudtl.dat", "v8_context_snapshot.bin" }) ReadAll(folder, names);
        ReadAll(Path.Combine(code, "main"), "*.js");
        ReadAll(Path.Combine(code, "main", "chunks"), "*.js");
        ReadAll(Path.Combine(code, "renderer", "assets"), "index-*");
    }

    static void ReadAll(string folder, string names)
    {
        Attempt(() => { foreach (var file in Directory.GetFiles(folder, names)) Attempt(() => Read(file)); });
    }

    /// Without this the app only starts more slowly.
    static void Attempt(Action work)
    {
        try { work(); }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    static void Map(string name)
    {
        using (var file = new FileStream(name, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
        {
            var section = Native.CreateFileMapping(file.SafeFileHandle, IntPtr.Zero, ReadOnly | AsProgram, 0, 0, null);
            if (section == IntPtr.Zero) return;
            var view = Native.MapViewOfFile(section, ToRead, 0, 0, UIntPtr.Zero);
            if (view != IntPtr.Zero)
            {
                var range = new Native.Range { Place = view, Size = (UIntPtr)(ulong)file.Length };
                Native.PrefetchVirtualMemory(Native.GetCurrentProcess(), (UIntPtr)1, ref range, 0);
                Native.UnmapViewOfFile(view);
            }
            Native.CloseHandle(section);
        }
    }

    static void Read(string name)
    {
        var room = new byte[1 << 20];
        var share = FileShare.ReadWrite | FileShare.Delete;
        using (var file = new FileStream(name, FileMode.Open, FileAccess.Read, share, 1, FileOptions.SequentialScan))
            while (file.Read(room, 0, room.Length) > 0) { }
    }
}

static class OpenWindows
{
    /// The processes that have a window on the screen with a title.
    static HashSet<int> Owners()
    {
        var found = new HashSet<int>();
        Native.EnumWindows((window, more) =>
        {
            int process;
            if (!Native.IsWindowVisible(window) || Native.GetWindowTextLength(window) == 0) return true;
            Native.GetWindowThreadProcessId(window, out process);
            found.Add(process);
            return true;
        }, IntPtr.Zero);
        return found;
    }

    /// The file of a program where it really is, also if it was started through a link to its folder.
    public static string ProgramOf(int process)
    {
        var handle = Native.OpenProcess(0x1000, false, process);
        if (handle == IntPtr.Zero) return "";
        var name = new StringBuilder(1024);
        var size = name.Capacity;
        var isKnown = Native.QueryFullProcessImageName(handle, 0, name, ref size);
        Native.CloseHandle(handle);
        return isKnown ? name.ToString() : "";
    }

    public static bool HasOne(int process) { return Owners().Contains(process); }

    public static bool IsOpen(string program)
    {
        return Owners().Any(one => string.Equals(ProgramOf(one), program, StringComparison.OrdinalIgnoreCase));
    }
}

/// The logo, the name and the sign of work of the app: a light that runs round eight squares, as in `snake.css`.
class Splash : Form
{
    const int Turn = 1100, Pulse = 1600, Patience = 120000;
    /// Where the squares stand, in the order of the light.
    static readonly Point[] Squares =
    {
        new Point(0, 0), new Point(1, 0), new Point(2, 0), new Point(2, 1),
        new Point(2, 2), new Point(1, 2), new Point(0, 2), new Point(0, 1),
    };

    readonly Func<Process> start;
    readonly Image logo;
    readonly Font font;
    readonly float scale;
    readonly bool isStill;
    readonly Stopwatch clock = Stopwatch.StartNew();
    readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer { Interval = 30 };
    readonly RectangleF sign;
    volatile Process app;
    volatile Exception failure;

    public Exception Failure { get { return failure; } }

    public Splash(string title, Color back, Color text, Func<Process> start)
    {
        this.start = start;
        Text = title;
        BackColor = back;
        ForeColor = text;
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        DoubleBuffered = true;
        using (var screen = Graphics.FromHwnd(IntPtr.Zero)) scale = screen.DpiX / 96;
        AutoScaleMode = AutoScaleMode.None;
        StartPosition = FormStartPosition.Manual;
        Size = new Size((int)(320 * scale), (int)(200 * scale));
        var area = Screen.FromPoint(Cursor.Position).WorkingArea;
        Location = new Point(area.X + (area.Width - Width) / 2, area.Y + (area.Height - Height) / 2);
        logo = Image.FromStream(Assembly.GetExecutingAssembly().GetManifestResourceStream("logo.png"));
        font = new Font("Segoe UI", 20 * scale, GraphicsUnit.Pixel);
        sign = new RectangleF(Width / 2f - 11 * scale, 152 * scale, 22 * scale, 22 * scale);
        bool moves;
        isStill = Native.SystemParametersInfo(0x1042, 0, out moves, 0) && !moves;
        timer.Tick += (sender, e) => Look();
    }

    protected override CreateParams CreateParams
    {
        get
        {
            var made = base.CreateParams;
            made.ClassStyle |= 0x20000; // a shadow
            made.ExStyle |= 0x80; // not among the windows of Alt+Tab
            return made;
        }
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        var round = 2;
        Native.DwmSetWindowAttribute(Handle, 33, ref round, sizeof(int)); // Windows 10 does not know it
    }

    protected override void OnShown(EventArgs e)
    {
        base.OnShown(e);
        Update();
        timer.Start();
        new Thread(() =>
        {
            try { app = start(); }
            catch (Exception error) { failure = error; }
        }) { IsBackground = true }.Start();
    }

    void Look()
    {
        Invalidate(Rectangle.Ceiling(sign));
        var isOver = failure != null || clock.ElapsedMilliseconds > Patience;
        if (isOver || (app != null && (app.HasExited || OpenWindows.HasOne(app.Id)))) Close();
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        var page = e.Graphics;
        page.SmoothingMode = SmoothingMode.AntiAlias;
        page.InterpolationMode = InterpolationMode.HighQualityBicubic;
        page.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
        if (!Rectangle.Ceiling(sign).Contains(e.ClipRectangle))
        {
            page.DrawImage(logo, Width / 2f - 28 * scale, 28 * scale, 56 * scale, 56 * scale);
            using (var brush = new SolidBrush(ForeColor))
            using (var middle = new StringFormat { Alignment = StringAlignment.Center })
                page.DrawString(Text, font, brush, new RectangleF(0, 98 * scale, Width, 36 * scale), middle);
        }
        for (var place = 0; place < Squares.Length; place++) Draw(page, place);
    }

    void Draw(Graphics page, int place)
    {
        var gap = sign.Width * 0.09f;
        var size = (sign.Width - 2 * gap) / 3;
        using (var brush = new SolidBrush(Color.FromArgb((int)(255 * LightOf(place)), ForeColor)))
            page.FillRectangle(brush, sign.X + Squares[place].X * (size + gap), sign.Y + Squares[place].Y * (size + gap), size, size);
    }

    double LightOf(int place)
    {
        double now = clock.ElapsedMilliseconds;
        // Who wants no movement in Windows gets a slow pulse, as in the app.
        if (isStill) return 0.65 + 0.35 * Math.Cos(Math.PI * now / Pulse);
        var since = now / Turn - place / (double)Squares.Length;
        return 1 - 0.85 * (since - Math.Floor(since));
    }
}

static class Program
{
    const string Own = "Start.exe";

    [STAThread]
    static int Main()
    {
        var self = Assembly.GetExecutingAssembly();
        var program = AppOf(self.Location);
        var title = ((AssemblyProductAttribute)Attribute.GetCustomAttribute(self, typeof(AssemblyProductAttribute))).Product;
        Native.SetProcessDPIAware();
        Application.EnableVisualStyles();
        try
        {
            var here = OpenWindows.ProgramOf(Process.GetCurrentProcess().Id);
            var real = here == "" ? program : AppOf(here);
            // The app that is open only comes to the front, which needs no waiting.
            if (OpenWindows.IsOpen(real)) { Start(program); return 0; }
            var data = Environment.GetEnvironmentVariable("ADE_DATA_DIR") ??
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), title);
            bool isFirst;
            using (new Mutex(true, "Local\\" + title + NumberOf(real + "|" + data), out isFirst))
            {
                // Another click while the app is on its way.
                if (!isFirst) return 0;
                return Show(title, data, program);
            }
        }
        catch (Exception error) { return Fail(title, program, error); }
    }

    static string AppOf(string self) { return self.Substring(0, self.Length - Own.Length) + ".exe"; }

    static int Show(string title, string data, string program)
    {
        Color back, text;
        Colors(data, out back, out text);
        using (var splash = new Splash(title, back, text, () =>
        {
            Files.Fetch(program);
            return Start(program);
        }))
        {
            Application.Run(splash);
            return splash.Failure == null ? 0 : Fail(title, program, splash.Failure);
        }
    }

    static int Fail(string title, string program, Exception error)
    {
        MessageBox.Show(program + "\n\n" + error.Message, title, MessageBoxButtons.OK, MessageBoxIcon.Error);
        return 1;
    }

    static Process Start(string program)
    {
        // The app, also one that is open already, may take the place in front from this program.
        Native.AllowSetForegroundWindow(-1);
        return Process.Start(new ProcessStartInfo(program, Arguments()) { UseShellExecute = false });
    }

    /// As they were written, without this program itself.
    static string Arguments()
    {
        return Regex.Replace(Environment.CommandLine, "^\\s*(\"[^\"]*\"|\\S+)\\s*", "");
    }

    /// The app leaves the colours of its theme for its next start. Without them those of Windows have to do.
    static void Colors(string data, out Color back, out Color text)
    {
        var words = Regex.Match(Saved(Path.Combine(data, "splash.txt")), "^#([0-9a-f]{6}) #([0-9a-f]{6})\\s*$", RegexOptions.IgnoreCase);
        const string place = @"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize";
        var isLight = !words.Success && Equals(Registry.GetValue(place, "AppsUseLightTheme", 1), 1);
        back = ColorOf(words.Success ? words.Groups[1].Value : isLight ? "ffffff" : "16181d");
        text = ColorOf(words.Success ? words.Groups[2].Value : isLight ? "1f2430" : "d7dae0");
    }

    static string Saved(string file)
    {
        try { return File.ReadAllText(file); }
        catch (IOException) { return ""; }
        catch (UnauthorizedAccessException) { return ""; }
    }

    static Color ColorOf(string hex) { return Color.FromArgb(255, Color.FromArgb(int.Parse(hex, NumberStyles.HexNumber))); }

    static string NumberOf(string text)
    {
        using (var sums = System.Security.Cryptography.SHA256.Create())
            return BitConverter.ToString(sums.ComputeHash(Encoding.UTF8.GetBytes(text.ToLowerInvariant())), 0, 8);
    }
}
