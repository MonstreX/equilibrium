// Draws the splash into a picture without a screen and tells its colours, see `start-windows.e2e.ts`: that of a corner, and the lightest
// one between the logo and the sign of work, where the name stands.
using System;
using System.Drawing;

static class Look
{
    [STAThread]
    static void Main()
    {
        using (var splash = new Splash("Some", () => null))
        using (var picture = new Bitmap(splash.Width, splash.Height))
        {
            var handle = splash.Handle;
            splash.DrawToBitmap(picture, new Rectangle(0, 0, splash.Width, splash.Height));
            var lightest = Color.Black;
            for (var y = picture.Height / 2; y < picture.Height * 2 / 3; y++)
                for (var x = 0; x < picture.Width; x++)
                    if (picture.GetPixel(x, y).GetBrightness() > lightest.GetBrightness()) lightest = picture.GetPixel(x, y);
            Console.WriteLine(ColorTranslator.ToHtml(picture.GetPixel(1, 1)) + " " + ColorTranslator.ToHtml(lightest));
        }
    }
}
