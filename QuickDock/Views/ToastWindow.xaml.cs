using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media.Animation;
using System.Windows.Threading;
using QuickDock.Services;

namespace QuickDock.Views;

/// <summary>Dock 下方的一次性提示条，不抢焦点、可穿透。</summary>
public partial class ToastWindow : Window
{
    private static ToastWindow? _instance;

    private readonly DispatcherTimer _timer;
    private int _token;

    private ToastWindow()
    {
        InitializeComponent();
        SourceInitialized += OnSourceInitialized;

        _timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(3) };
        _timer.Tick += (_, _) =>
        {
            _timer.Stop();
            FadeOut();
        };
    }

    public static void ShowMessage(string message)
    {
        _instance ??= new ToastWindow();
        _instance.ShowMessageCore(message);
    }

    private void ShowMessageCore(string message)
    {
        _token++;
        Message.Text = message;
        Opacity = 0;

        if (!IsVisible) Show();
        UpdateLayout();
        PositionBelowDock();

        var token = _token;
        var fadeIn = new DoubleAnimation(0, 1, TimeSpan.FromMilliseconds(160))
        {
            FillBehavior = FillBehavior.Stop
        };
        fadeIn.Completed += (_, _) =>
        {
            if (token == _token) Opacity = 1;
        };
        BeginAnimation(OpacityProperty, fadeIn);

        _timer.Stop();
        _timer.Start();
    }

    private void FadeOut()
    {
        var token = ++_token;
        var fadeOut = new DoubleAnimation(1, 0, TimeSpan.FromMilliseconds(180))
        {
            FillBehavior = FillBehavior.Stop
        };
        fadeOut.Completed += (_, _) =>
        {
            if (token != _token) return;
            Hide();
            Opacity = 1;
        };
        BeginAnimation(OpacityProperty, fadeOut);
    }

    private void PositionBelowDock()
    {
        var handle = new WindowInteropHelper(this).Handle;
        if (handle == IntPtr.Zero) return;

        var monitor = NativeMethods.MonitorFromWindow(handle, NativeMethods.MONITOR_DEFAULTTOPRIMARY);
        var info = new NativeMethods.MONITORINFO { cbSize = Marshal.SizeOf<NativeMethods.MONITORINFO>() };
        if (!NativeMethods.GetMonitorInfo(monitor, ref info)) return;
        if (!NativeMethods.GetWindowRect(handle, out var rect)) return;

        var dpi = NativeMethods.GetDpiForWindow(handle);
        var scale = dpi <= 0 ? 1.0 : dpi / 96.0;
        var x = info.rcWork.Left + (info.rcWork.Width - rect.Width) / 2;
        var y = info.rcWork.Top + (int)Math.Round(74 * scale);

        NativeMethods.SetWindowPos(
            handle,
            NativeMethods.HWND_TOPMOST,
            x, y,
            0, 0,
            NativeMethods.SWP_NOSIZE | NativeMethods.SWP_NOACTIVATE);
    }

    private void OnSourceInitialized(object? sender, EventArgs e)
    {
        var handle = new WindowInteropHelper(this).Handle;
        if (handle == IntPtr.Zero) return;

        var style = NativeMethods.GetWindowLong(handle, NativeMethods.GWL_EXSTYLE);
        style |= NativeMethods.WS_EX_TOOLWINDOW
                 | NativeMethods.WS_EX_NOACTIVATE
                 | NativeMethods.WS_EX_TRANSPARENT;
        NativeMethods.SetWindowLong(handle, NativeMethods.GWL_EXSTYLE, style);
    }
}
