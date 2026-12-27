using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

// Only for the QQ Music desktop client which reports its timeline but ignores SMTC seeks.
internal static class QQSeek
{
    [StructLayout(LayoutKind.Sequential)] struct Rect { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] static extern bool IsIconic(nint h);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(nint h);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(nint h, int cmd);
    [DllImport("user32.dll")] static extern bool GetClientRect(nint h, out Rect rect);
    [DllImport("user32.dll")] static extern uint GetDpiForWindow(nint h);
    [DllImport("user32.dll")] static extern nint SetThreadDpiAwarenessContext(nint ctx);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(nint h, StringBuilder name, int max);
    [DllImport("user32.dll")] static extern bool PrintWindow(nint h, nint dc, uint flags);
    [DllImport("user32.dll")] static extern nint SendMessageTimeout(nint h, uint msg, nint keys, nint point, uint flags, uint ms, out nint result);

    public static bool Seek(string title, double fraction, double current)
    {
        if (string.IsNullOrWhiteSpace(title)) return false;
        foreach (var process in Process.GetProcessesByName("QQMusic"))
        using (process)
        {
            var h = process.MainWindowHandle;
            var name = new StringBuilder(128);
            if (h == 0 || !IsWindowVisible(h) || !process.MainWindowTitle.Contains(title, StringComparison.OrdinalIgnoreCase)
                || GetClassName(h, name, name.Capacity) == 0 || name.ToString() != "TXGuiFoundation") continue;
            var old = SetThreadDpiAwarenessContext(-4);
            var minimized = IsIconic(h);
            try
            {
                if (minimized) {
                    if (!ShowWindowAsync(h, 4)) return false;
                    Thread.Sleep(550);
                }
                if (!GetClientRect(h, out var r) || r.Right < 700 || r.Bottom < 300 || (long)r.Right*r.Bottom > 20000000) return false;
                var scale = GetDpiForWindow(h) / 96.0;
                // Only examine the bottom strip of this player window. No desktop cursor movement.
                using var strip = new Bitmap(r.Right, r.Bottom);
                using (var graphics = Graphics.FromImage(strip)) {
                    var dc = graphics.GetHdc();
                    try {
                        if (!PrintWindow(h, dc, 3)) return false;
                    } finally { graphics.ReleaseHdc(dc); }
                }
                var point = Locate(strip, scale, fraction, current);
                if (point == null) return false;
                process.Refresh();
                if (process.MainWindowHandle != h || !process.MainWindowTitle.Contains(title, StringComparison.OrdinalIgnoreCase)
                    || !GetClientRect(h, out var now) || now.Right != r.Right || now.Bottom != r.Bottom) return false;
                int packed = point.Value.X | (point.Value.Y << 16);
                foreach (uint msg in new uint[]{0x200, 0x201, 0x202})
                    if (SendMessageTimeout(h, msg, msg == 0x201 ? 1 : 0, packed, 2, 250, out _) == 0) return false;
                Thread.Sleep(350);
                return true;
            }
            finally
            {
                if (minimized && !IsIconic(h)) ShowWindowAsync(h, 7);
                SetThreadDpiAwarenessContext(old);
            }
        }
        return false;
    }

    static Point? Locate(Bitmap b, double scale, double fraction, double current)
    {
        // Require a continuous thin horizontal bar centered under the transport controls.
        int mid = (int)(b.Width/2 + 110*scale), y0 = b.Height - (int)(30*scale);
        int gap = (int)(6*scale);
        if (mid + 160*scale >= b.Width || gap < 3) return null;
        for (int delta = 0; delta <= gap; delta++)
        {
            int y = y0 + (delta%2==0 ? delta/2 : -(delta+1)/2);
            int Contrast(int x) {
                int v = b.GetPixel(x,y).G;
                return Math.Min(Math.Abs(v-b.GetPixel(x,y-gap).G), Math.Abs(v-b.GetPixel(x,y+gap).G));
            }
            int left=mid, right=mid;
            while (left>mid-155*scale && Contrast(left)>=12) left--;
            while (right<mid+155*scale && Contrast(right)>=12) right++;
            left++; right--;
            int width = right-left;
            if (width < 245*scale || width > 285*scale || Math.Abs((left+right)/2-mid)>4*scale) continue;
            if (current > .05 && current < .95) {
                int boundary = left + (int)(current*width);
                int margin = Math.Max(3,(int)(.045*width));
                if (Math.Abs(Contrast(boundary-margin)-Contrast(boundary+margin)) < 22) continue;
            }
            return new Point(left + 1 + (int)Math.Round((width-2)*fraction),y);
        }
        return null;
    }
}
