# Helper process of ADE: keeps every process started from a tab in a Windows job object, so that all of them can be
# ended together, also those whose parent has already exited. When the core of ADE ends or fails, this one ends too, Windows
# closes the jobs and with them everything they contain.
#
# Reads lines "add <tab> <pid> <pid of the core>", "release <tab>", "stop <number> <tab>" (answers "<number>") and
# "inside <number> <tab> <pid>..." (answers "<number> <pid>:<start>..." for those that belong to the tab, with the time
# of their start). The number tells the questions apart. Says "ready" first. Keep this file ASCII.

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;

public static class AdeJobs {
  [StructLayout(LayoutKind.Sequential)]
  struct BasicLimits {
    public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
    public uint LimitFlags;
    public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
    public uint ActiveProcessLimit;
    public UIntPtr Affinity;
    public uint PriorityClass, SchedulingClass;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct ExtendedLimits {
    public BasicLimits Basic;
    public ulong Read, Write, Other, ReadBytes, WriteBytes, OtherBytes;
    public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct Accounting {
    public long TotalUserTime, TotalKernelTime, ThisPeriodTotalUserTime, ThisPeriodTotalKernelTime;
    public uint TotalPageFaultCount, TotalProcesses, ActiveProcesses, TotalTerminatedProcesses;
  }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct ProcessEntry {
    public uint Size, Usage, Id;
    public IntPtr DefaultHeap;
    public uint Module, Threads, ParentId;
    public int Priority;
    public uint Flags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string File;
  }

  [DllImport("kernel32.dll")] static extern IntPtr CreateJobObjectW(IntPtr attributes, IntPtr name);
  [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int kind, ref ExtendedLimits info, int size);
  [DllImport("kernel32.dll")] static extern bool QueryInformationJobObject(IntPtr job, int kind, out Accounting info, int size, IntPtr length);
  [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr process, out uint code);
  [DllImport("kernel32.dll")] static extern bool IsProcessInJob(IntPtr process, IntPtr job, out bool result);
  [DllImport("kernel32.dll")] static extern bool TerminateJobObject(IntPtr job, uint code);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint id);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll")] static extern bool GetProcessTimes(IntPtr process, out long created, out long exited, out long kernel, out long user);
  [DllImport("kernel32.dll")] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint id);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32FirstW(IntPtr snapshot, ref ProcessEntry entry);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32NextW(IntPtr snapshot, ref ProcessEntry entry);

  const uint KillOnJobClose = 0x2000;
  const uint QueryLimited = 0x1000;
  const uint StillActive = 259;
  const uint SetQuotaAndTerminate = 0x0100 | 0x0001;
  static readonly Dictionary<string, IntPtr> jobs = new Dictionary<string, IntPtr>();

  static IntPtr Create() {
    IntPtr job = CreateJobObjectW(IntPtr.Zero, IntPtr.Zero);
    ExtendedLimits limits = new ExtendedLimits();
    limits.Basic.LimitFlags = KillOnJobClose;
    SetInformationJobObject(job, 9, ref limits, Marshal.SizeOf(typeof(ExtendedLimits)));
    return job;
  }

  public class Item {
    public uint Id, Parent;
    public long Created;
    public Item(uint id, uint parent, long created) { Id = id; Parent = parent; Created = created; }
  }

  static long Created(IntPtr process) {
    long created, exited, kernel, user;
    return GetProcessTimes(process, out created, out exited, out kernel, out user) ? created : 0;
  }

  static void Assign(IntPtr job, Item item) {
    IntPtr process = OpenProcess(QueryLimited | SetQuotaAndTerminate, false, item.Id);
    if (process == IntPtr.Zero) return;
    // The number may have gone to another process since the list was made.
    if (Created(process) == item.Created) AssignProcessToJobObject(job, process);
    CloseHandle(process);
  }

  static List<Item> Processes() {
    List<Item> result = new List<Item>();
    IntPtr snapshot = CreateToolhelp32Snapshot(2, 0);
    ProcessEntry entry = new ProcessEntry();
    entry.Size = (uint)Marshal.SizeOf(typeof(ProcessEntry));
    for (bool more = Process32FirstW(snapshot, ref entry); more; more = Process32NextW(snapshot, ref entry)) {
      IntPtr process = OpenProcess(QueryLimited, false, entry.Id);
      if (process == IntPtr.Zero) continue;
      result.Add(new Item(entry.Id, entry.ParentId, Created(process)));
      CloseHandle(process);
    }
    CloseHandle(snapshot);
    return result;
  }

  // The shell and its descendants, or nothing if `root` is not a child of `app`. Windows keeps the number of a parent
  // that has exited and gives it to new processes, so a real child is also younger than its parent.
  public static List<Item> Family(List<Item> all, uint root, uint app) {
    Dictionary<uint, Item> byId = new Dictionary<uint, Item>();
    foreach (Item item in all) byId[item.Id] = item;
    List<Item> family = new List<Item>();
    Item shell, parent;
    if (!byId.TryGetValue(root, out shell) || !byId.TryGetValue(app, out parent)) return family;
    if (shell.Parent != app || shell.Created < parent.Created) return family;
    family.Add(shell);
    for (int i = 0; i < family.Count; i++)
      foreach (Item item in all)
        if (item.Parent == family[i].Id && item.Created >= family[i].Created && !family.Contains(item)) family.Add(item);
    return family;
  }

  // New children enter the job by themselves; those the shell has started before this moment are added here.
  static void Add(string tab, uint root, uint app) {
    IntPtr job;
    if (!jobs.TryGetValue(tab, out job)) jobs[tab] = job = Create();
    HashSet<uint> known = new HashSet<uint>();
    for (bool found = true; found;) {
      found = false;
      foreach (Item item in Family(Processes(), root, app)) {
        if (!known.Add(item.Id)) continue;
        Assign(job, item);
        found = true;
      }
    }
  }

  static void Stop(string tab) {
    IntPtr job;
    if (!jobs.TryGetValue(tab, out job)) return;
    jobs.Remove(tab);
    TerminateJobObject(job, 1);
    Accounting info;
    for (int i = 0; i < 150; i++) {
      if (!QueryInformationJobObject(job, 1, out info, Marshal.SizeOf(typeof(Accounting)), IntPtr.Zero)) break;
      if (info.ActiveProcesses == 0) break;
      Thread.Sleep(20);
    }
    CloseHandle(job);
  }

  // What is still in the job goes on, and the job is gone with the last of it.
  static void Release(string tab) {
    IntPtr job;
    if (!jobs.TryGetValue(tab, out job)) return;
    jobs.Remove(tab);
    ExtendedLimits none = new ExtendedLimits();
    SetInformationJobObject(job, 9, ref none, Marshal.SizeOf(typeof(ExtendedLimits)));
    CloseHandle(job);
  }

  static string Inside(string[] words) {
    string answer = words[1];
    IntPtr job;
    if (!jobs.TryGetValue(words[2], out job)) return answer;
    for (int i = 3; i < words.Length; i++) {
      uint id;
      IntPtr process = uint.TryParse(words[i], out id) ? OpenProcess(QueryLimited, false, id) : IntPtr.Zero;
      if (process == IntPtr.Zero) continue;
      bool found;
      uint code;
      // A process that has ended stays as long as somebody holds its handle.
      bool runs = GetExitCodeProcess(process, out code) && code == StillActive;
      if (runs && IsProcessInJob(process, job, out found) && found) answer += " " + words[i] + ":" + Created(process);
      CloseHandle(process);
    }
    return answer;
  }

  public static void Run() {
    Console.Out.WriteLine("ready");
    Console.Out.Flush();
    for (string line = Console.In.ReadLine(); line != null; line = Console.In.ReadLine()) {
      string[] words = line.Split(' ');
      if (words[0] == "add") Add(words[1], uint.Parse(words[2]), uint.Parse(words[3]));
      if (words[0] == "release") Release(words[1]);
      if (words[0] == "inside") {
        Console.Out.WriteLine(Inside(words));
        Console.Out.Flush();
      }
      if (words[0] == "stop") {
        Stop(words[2]);
        Console.Out.WriteLine(words[1]);
        Console.Out.Flush();
      }
    }
  }
}
'@
[AdeJobs]::Run()
