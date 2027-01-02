// Stands in for the program of GitHub: no test may reach it. Keeps what it was asked for in the folder FAKE_GH; without that
// folder, and with a file `off` in it, it is as one that nobody has logged in.
using System;
using System.IO;
using System.Text;

static class FakeGh {
  static int Main(string[] args) {
    string folder = Environment.GetEnvironmentVariable("FAKE_GH");
    if (string.IsNullOrEmpty(folder) || File.Exists(Path.Combine(folder, "off"))) {
      Console.Error.WriteLine("To get started with GitHub CLI, please run:  gh auth login");
      return 4;
    }
    string input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false)).ReadToEnd();
    File.AppendAllText(Path.Combine(folder, "calls.txt"), string.Join("\n", args) + "\n--\n" + input + "\n==\n");
    string open = Path.Combine(folder, "open.json");
    if (args.Length > 1 && args[1] == "list") Console.Write(File.Exists(open) ? File.ReadAllText(open) : "[]");
    else Console.WriteLine("https://github.com/test/shop/pull/42");
    return 0;
  }
}
