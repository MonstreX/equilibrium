// Stands in for the app behind the small program for its start, see `start-windows.e2e.ts`. It writes down what it was started with
// and does what STAND_IN says: "window <ms>" shows a window after this time, "end <ms>" ends without one.
using System;
using System.IO;
using System.Threading;
using System.Windows.Forms;

static class StandIn
{
    [STAThread]
    static void Main(string[] args)
    {
        File.AppendAllText(Environment.GetEnvironmentVariable("STAND_IN_LOG"), string.Join("|", args) + "\n");
        var order = Environment.GetEnvironmentVariable("STAND_IN").Split(' ');
        Thread.Sleep(int.Parse(order[1]));
        if (order[0] != "window") return;
        // It ends by itself: a test that looks away too early does not know it, and nobody else would end it.
        var end = new System.Windows.Forms.Timer { Interval = 12000, Enabled = true };
        end.Tick += (sender, e) => Application.Exit();
        Application.Run(new Form { Text = "The app" });
    }
}
