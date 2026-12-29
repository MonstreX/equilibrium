// What Windows offers only to programs of its own kind. Compiled by `package.ts` with the compiler that Windows has.
//   windows.exe brand <target.exe> <donor.exe>   gives the target the icon, the name and the version of the donor
//   windows.exe hidden <program> [arguments]     runs a program on a desktop that nobody sees, until its end
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

static class Program
{
    static readonly int[] Types = { 3, 14, 16 }; // icons, groups of icons, version
    const int GroupIcon = 14;

    class Resource
    {
        public int Type;
        public object Name;
        public ushort Language;
        public byte[] Data;
    }

    delegate bool OnName(IntPtr module, IntPtr type, IntPtr name, IntPtr more);
    delegate bool OnLanguage(IntPtr module, IntPtr type, IntPtr name, ushort language, IntPtr more);

    [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr LoadLibraryEx(string file, IntPtr zero, uint flags);
    [DllImport("kernel32")] static extern bool FreeLibrary(IntPtr module);
    [DllImport("kernel32", CharSet = CharSet.Unicode)]
    static extern bool EnumResourceNames(IntPtr module, IntPtr type, OnName each, IntPtr more);
    [DllImport("kernel32", CharSet = CharSet.Unicode)]
    static extern bool EnumResourceLanguages(IntPtr module, IntPtr type, IntPtr name, OnLanguage each, IntPtr more);
    [DllImport("kernel32", CharSet = CharSet.Unicode)]
    static extern IntPtr FindResourceEx(IntPtr module, IntPtr type, IntPtr name, ushort language);
    [DllImport("kernel32")] static extern IntPtr LoadResource(IntPtr module, IntPtr found);
    [DllImport("kernel32")] static extern IntPtr LockResource(IntPtr loaded);
    [DllImport("kernel32")] static extern uint SizeofResource(IntPtr module, IntPtr found);
    [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr BeginUpdateResource(string file, bool deleteAll);
    [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool UpdateResource(IntPtr update, IntPtr type, IntPtr name, ushort language, byte[] data, int size);
    [DllImport("kernel32", SetLastError = true)] static extern bool EndUpdateResource(IntPtr update, bool discard);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct StartupInfo
    {
        public int Size;
        public string Reserved, Desktop, Title;
        public int X, Y, Width, Height, Columns, Rows, Fill, Flags;
        public short Show, ReservedSize;
        public IntPtr ReservedData, Input, Output, Error;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct ProcessInfo { public IntPtr Process, Thread; public int ProcessId, ThreadId; }

    [DllImport("user32", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr CreateDesktop(string name, IntPtr device, IntPtr mode, int flags, uint access, IntPtr security);
    [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CreateProcess(string file, StringBuilder line, IntPtr a, IntPtr b, bool inherit, uint flags,
        IntPtr environment, string folder, ref StartupInfo startup, out ProcessInfo process);
    [DllImport("kernel32")] static extern uint WaitForSingleObject(IntPtr handle, uint ms);
    [DllImport("kernel32")] static extern bool GetExitCodeProcess(IntPtr process, out int code);

    static int Main(string[] args)
    {
        try
        {
            if (args.Length == 3 && args[0] == "brand") { Brand(args[1], args[2]); return 0; }
            if (args.Length > 1 && args[0] == "hidden") return Hidden(args);
            Console.Error.WriteLine("brand <target> <donor> | hidden <program> [arguments]");
            return 2;
        }
        catch (Exception error) { Console.Error.WriteLine(error.Message); return 1; }
    }

    static void Check(bool ok) { if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error()); }

    static bool IsNumber(IntPtr name) { return ((ulong)name.ToInt64() >> 16) == 0; }

    static List<Resource> Read(string file)
    {
        var all = new List<Resource>();
        var module = LoadLibraryEx(file, IntPtr.Zero, 0x22); // only as data
        Check(module != IntPtr.Zero);
        foreach (var type in Types)
        {
            OnLanguage onLanguage = (m, t, name, language, more) =>
            {
                var found = FindResourceEx(m, t, name, language);
                var data = new byte[SizeofResource(m, found)];
                Marshal.Copy(LockResource(LoadResource(m, found)), data, 0, data.Length);
                var key = IsNumber(name) ? (object)name.ToInt32() : Marshal.PtrToStringUni(name);
                all.Add(new Resource { Type = type, Name = key, Language = language, Data = data });
                return true;
            };
            OnName onName = (m, t, name, more) => { EnumResourceLanguages(m, t, name, onLanguage, more); return true; };
            EnumResourceNames(module, (IntPtr)type, onName, IntPtr.Zero);
        }
        FreeLibrary(module);
        return all;
    }

    static void Write(IntPtr update, Resource one, object key, byte[] data)
    {
        var text = key as string;
        var name = text == null ? (IntPtr)(int)key : Marshal.StringToHGlobalUni(text);
        Check(UpdateResource(update, (IntPtr)one.Type, name, one.Language, data, data == null ? 0 : data.Length));
    }

    static void Brand(string target, string donor)
    {
        var old = Read(target);
        var own = Read(donor);
        if (!own.Exists(one => one.Type == GroupIcon)) throw new Exception("The donor has no icon");
        var update = BeginUpdateResource(target, false);
        Check(update != IntPtr.Zero);
        foreach (var one in old) Write(update, one, one.Name, null);
        foreach (var one in own)
        {
            Write(update, one, one.Name, one.Data);
            // Electron looks for its icon under this number.
            if (one.Type == GroupIcon) Write(update, one, 1, one.Data);
        }
        Check(EndUpdateResource(update, false));
    }

    static string Quote(string text) { return "\"" + text + "\""; }

    static int Hidden(string[] args)
    {
        var name = "equilibrium-check-" + System.Diagnostics.Process.GetCurrentProcess().Id;
        // It exists as long as this program holds it.
        Check(CreateDesktop(name, IntPtr.Zero, IntPtr.Zero, 0, 0x10000000, IntPtr.Zero) != IntPtr.Zero);
        var line = new StringBuilder(Quote(args[1]));
        for (var i = 2; i < args.Length; i++) line.Append(" ").Append(Quote(args[i]));
        var startup = new StartupInfo { Desktop = name };
        startup.Size = Marshal.SizeOf(startup);
        ProcessInfo process;
        Check(CreateProcess(args[1], line, IntPtr.Zero, IntPtr.Zero, false, 0, IntPtr.Zero, null, ref startup, out process));
        Console.WriteLine(process.ProcessId);
        WaitForSingleObject(process.Process, 0xFFFFFFFF);
        int code;
        GetExitCodeProcess(process.Process, out code);
        return code;
    }
}
