// Stands in for Claude Code in the live tests: the user's real agent and profiles are never started.
using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;

static class FakeClaude {
  static readonly string Set = Environment.GetEnvironmentVariable("CLAUDE_CONFIG_DIR");
  static readonly string Profile = string.IsNullOrEmpty(Set)
    ? Path.Combine(Environment.GetEnvironmentVariable("USERPROFILE"), ".claude") : Set;
  static readonly string Login = Path.Combine(Profile, ".credentials.json");

  static void Title(string text) { Console.Write("\u001b]0;" + text + "\u0007"); }

  static void Status() {
    string name = Path.GetFileName(Profile);
    Console.WriteLine(File.Exists(Login)
      ? "{\"loggedIn\": true, \"email\": \"" + name + "@test\", \"subscriptionType\": \"pro\"}"
      : "{\"loggedIn\": false}");
  }

  // The first number is the length of the profile's name, so every account shows its own one.
  static void Usage() {
    if (Console.In.ReadToEnd().Trim() != "/usage" || !File.Exists(Login)) { Environment.ExitCode = 1; return; }
    Console.WriteLine("{\"type\":\"system\"}");
    Console.WriteLine("{\"type\":\"assistant\",\"usage_report\":{\"rate_limits\":{\"limits\":["
      + "{\"kind\":\"session\",\"percent\":" + Path.GetFileName(Profile).Length + ",\"resets_at\":\"2099-01-01T00:00:00Z\"},"
      + "{\"kind\":\"weekly_all\",\"percent\":85,\"resets_at\":\"2099-01-02T00:00:00Z\"}]}}}");
  }

  static readonly string Record = Path.Combine(Profile, "sessions", Process.GetCurrentProcess().Id + ".json");

  static void Keep(string id) {
    Directory.CreateDirectory(Path.GetDirectoryName(Record));
    File.WriteAllText(Record, "{\"kind\":\"interactive\",\"procStart\":\""
      + Process.GetCurrentProcess().StartTime.ToFileTimeUtc() + "\",\"sessionId\":\"" + id + "\",\"cwd\":\""
      + Directory.GetCurrentDirectory().Replace("\\", "\\\\") + "\"}");
  }

  static void Save(string file, string id, string line) {
    string last = File.Exists(file) ? Regex.Match(File.ReadAllLines(file).Last(), "\"uuid\":\"([^\"]+)\"").Groups[1].Value : null;
    string parent = last == null ? "null" : "\"" + last + "\"";
    File.AppendAllText(file, "{\"type\":\"user\",\"uuid\":\"" + Guid.NewGuid() + "\",\"parentUuid\":" + parent
      + ",\"sessionId\":\"" + id + "\",\"message\":{\"role\":\"user\",\"content\":\"" + line + "\"},\"timestamp\":\""
      + DateTime.UtcNow.ToString("o") + "\",\"isSidechain\":false}\n");
  }

  static string StatusCommand;

  // Every message fills a tenth of the context. Before the first one the agent does not know it.
  static void Tell(string id, int messages, bool limits) {
    if (StatusCommand == null) return;
    var info = new ProcessStartInfo("powershell.exe", "-NoProfile -Command \"" + StatusCommand.Replace("\"", "\\\"") + "\"");
    info.UseShellExecute = false;
    info.RedirectStandardInput = true;
    using (var shell = Process.Start(info)) {
      shell.StandardInput.WriteLine("{\"session_id\":\"" + id + "\",\"context_window\":{\"used_percentage\":"
        + (messages == 0 ? "null" : (messages * 10).ToString()) + "}"
        + (limits ? ",\"rate_limits\":{\"five_hour\":{\"used_percentage\":64,\"resets_at\":4070908800}}" : "") + "}");
      shell.StandardInput.Close();
      shell.WaitForExit();
    }
  }

  static string Browser;

  // `browse {"name": "read"}` calls a tool of the browser through the server named in the settings.
  static void Browse(string call) {
    string script = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "fake-mcp.mjs");
    var info = new ProcessStartInfo("node.exe", "\"" + script + "\" \"" + Browser + "\"");
    info.UseShellExecute = false;
    info.EnvironmentVariables["CALL"] = call;
    using (var node = Process.Start(info)) node.WaitForExit();
  }

  static void Talk(string id) {
    string key = Regex.Replace(Directory.GetCurrentDirectory(), "[^a-zA-Z0-9]", "-");
    string folder = Path.Combine(Profile, "projects", key);
    Directory.CreateDirectory(folder);
    string file = Path.Combine(folder, id + ".jsonl");
    int before = File.Exists(file) ? File.ReadAllLines(file).Length : 0;
    Console.WriteLine("profile=[" + Set + "] messages=" + before);
    Tell(id, before, false);
    Title("\u2733 ready");
    Keep(id);
    for (string line = Console.ReadLine(); line != null && line != "quit"; line = Console.ReadLine()) {
      if (line.StartsWith("browse ")) { Title("\u2802 browse"); Browse(line.Substring(7)); Title("\u2733 done"); continue; }
      if (line == "/clear") { id = Guid.NewGuid().ToString(); file = Path.Combine(folder, id + ".jsonl"); Keep(id); Title("\u2733 new"); continue; }
      Save(file, id, line);
      Title((line == "work" ? "\u2802" : "\u2733") + " " + line);
      Console.WriteLine("got " + line);
      Tell(id, File.ReadAllLines(file).Length, line == "limits");
    }
    File.Delete(Record);
  }

  // Shares the streams of this process.
  static void Chat(string[] args) {
    string script = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "fake-chat.mjs");
    var info = new ProcessStartInfo("node.exe", "\"" + script + "\" " + string.Join(" ", args.Select(a => "\"" + a.Replace("\"", "\\\"") + "\"")));
    info.UseShellExecute = false;
    using (var node = Process.Start(info)) { node.WaitForExit(); Environment.ExitCode = node.ExitCode; }
  }

  static void Main(string[] args) {
    Console.OutputEncoding = new UTF8Encoding(false);
    string config = args.FirstOrDefault(a => a.StartsWith("--mcp-config="));
    if (config != null) {
      Browser = config.Substring("--mcp-config=".Length);
      args = args.Where(a => a != config && a != "--allowedTools=mcp__ade-browser").ToArray();
    }
    if (args.Length > 1 && args[0] == "--settings") {
      StatusCommand = Regex.Match(File.ReadAllText(args[1]), "\"command\":\"([^\"]+)\"").Groups[1].Value;
      args = args.Skip(2).ToArray();
    }
    string all = string.Join(" ", args);
    if (all == "auth status") Status();
    else if (all == "--version") Console.WriteLine("9.8.7 (Claude Code)");
    else if (all == "auth login") { Directory.CreateDirectory(Profile); if (File.Exists(Path.Combine(Profile, "ask"))) { Console.WriteLine("Press Enter to log in"); Console.ReadLine(); } File.WriteAllText(Login, "{}"); Console.WriteLine("logged in"); }
    else if (all.StartsWith("-p ")) Usage();
    else if (all.Contains("--input-format")) Chat(args);
    else if (args.Length == 2 && (args[0] == "--session-id" || args[0] == "--resume")) Talk(args[1]);
    else if (args.Length == 0) Talk(Guid.NewGuid().ToString());
    else Console.WriteLine("profile=[" + Set + "] args=[" + all + "]");
  }
}
