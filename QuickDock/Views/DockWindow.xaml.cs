using System.Collections.ObjectModel;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Animation;
using Microsoft.Win32;
using QuickDock.Models;
using QuickDock.Services;

namespace QuickDock.Views;

public partial class DockWindow : Window
{
    public const int MaxItems = 10;

    private const double BarHeight = 64;
    private const double HiddenOffset = -90;

    private readonly ObservableCollection<DockItem> _items = new();
    private int _animationToken;

    public DockWindow()
    {
        InitializeComponent();
        ItemsHost.ItemsSource = _items;
        SourceInitialized += OnSourceInitialized;
        Loaded += (_, _) => PositionAtTop();
        SystemEvents.DisplaySettingsChanged += OnDisplaySettingsChanged;
    }

    public event Action<DockItem>? LaunchRequested;

    public event Action? EditRequested;

    public bool IsShown { get; private set; }

    public IntPtr Handle => new WindowInteropHelper(this).Handle;

    public double DpiScale
    {
        get
        {
            var handle = Handle;
            if (handle == IntPtr.Zero) return 1.0;
            var dpi = NativeMethods.GetDpiForWindow(handle);
            return dpi <= 0 ? 1.0 : dpi / 96.0;
        }
    }

    public void SetItems(IEnumerable<DockItem> items)
    {
        _items.Clear();
        foreach (var item in items.Take(MaxItems))
        {
            _items.Add(item);
        }

        UpdateEmptyState();
        RefreshValidation();
    }

    public void RefreshValidation()
    {
        foreach (var item in _items)
        {
            var error = Launcher.Validate(item);
            item.IsMissing = error != null;
            item.Error = error;
        }
    }

    /// <summary>把窗口摆到主屏工作区顶部居中。</summary>
    public void PositionAtTop()
    {
        var handle = Handle;
        if (handle == IntPtr.Zero) return;

        var monitor = NativeMethods.MonitorFromWindow(handle, NativeMethods.MONITOR_DEFAULTTOPRIMARY);
        var info = new NativeMethods.MONITORINFO { cbSize = Marshal.SizeOf<NativeMethods.MONITORINFO>() };
        if (!NativeMethods.GetMonitorInfo(monitor, ref info)) return;
        if (!NativeMethods.GetWindowRect(handle, out var rect)) return;

        var x = info.rcWork.Left + (info.rcWork.Width - rect.Width) / 2;
        NativeMethods.SetWindowPos(
            handle,
            NativeMethods.HWND_TOPMOST,
            x,
            info.rcWork.Top,
            0, 0,
            NativeMethods.SWP_NOSIZE | NativeMethods.SWP_NOACTIVATE);
    }

    internal bool IsInHotZone(NativeMethods.POINT point)
    {
        var handle = Handle;
        if (handle == IntPtr.Zero) return false;

        var monitor = NativeMethods.MonitorFromWindow(handle, NativeMethods.MONITOR_DEFAULTTOPRIMARY);
        var info = new NativeMethods.MONITORINFO { cbSize = Marshal.SizeOf<NativeMethods.MONITORINFO>() };
        if (!NativeMethods.GetMonitorInfo(monitor, ref info)) return false;

        var scale = DpiScale;
        var centerX = (info.rcWork.Left + info.rcWork.Right) / 2.0;
        var halfWidth = 110 * scale;
        var bandBottom = info.rcWork.Top + 4 * scale;

        return point.X >= centerX - halfWidth
               && point.X <= centerX + halfWidth
               && point.Y >= info.rcWork.Top
               && point.Y <= bandBottom;
    }

    internal bool IsInDock(NativeMethods.POINT point)
    {
        var handle = Handle;
        if (handle == IntPtr.Zero) return false;
        if (!NativeMethods.GetWindowRect(handle, out var rect)) return false;

        var barHeight = (int)Math.Round(BarHeight * DpiScale);
        return point.X >= rect.Left
               && point.X <= rect.Right
               && point.Y >= rect.Top
               && point.Y <= rect.Top + barHeight;
    }

    public void ShowDock()
    {
        if (IsShown) return;
        IsShown = true;
        SetClickThrough(false);
        EnsureTopmost();
        AnimateTo(0, clickThroughAfter: false);
    }

    public void HideDock()
    {
        if (!IsShown) return;
        IsShown = false;
        AnimateTo(HiddenOffset, clickThroughAfter: true);
    }

    private void SetClickThrough(bool enabled)
    {
        var handle = Handle;
        if (handle == IntPtr.Zero) return;

        var style = NativeMethods.GetWindowLong(handle, NativeMethods.GWL_EXSTYLE);
        if (enabled)
        {
            style |= NativeMethods.WS_EX_TRANSPARENT;
        }
        else
        {
            style &= ~NativeMethods.WS_EX_TRANSPARENT;
        }

        NativeMethods.SetWindowLong(handle, NativeMethods.GWL_EXSTYLE, style);
    }

    private void EnsureTopmost()
    {
        var handle = Handle;
        if (handle == IntPtr.Zero) return;
        NativeMethods.SetWindowPos(
            handle,
            NativeMethods.HWND_TOPMOST,
            0, 0, 0, 0,
            NativeMethods.SWP_NOMOVE | NativeMethods.SWP_NOSIZE | NativeMethods.SWP_NOACTIVATE);
    }

    private void AnimateTo(double value, bool clickThroughAfter)
    {
        var token = ++_animationToken;
        var animation = new DoubleAnimation
        {
            To = value,
            Duration = TimeSpan.FromMilliseconds(140),
            EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut },
            FillBehavior = FillBehavior.Stop
        };

        animation.Completed += (_, _) =>
        {
            if (token != _animationToken) return;
            Slide.Y = value;
            if (clickThroughAfter) SetClickThrough(true);
        };

        Slide.BeginAnimation(TranslateTransform.YProperty, animation);
    }

    private void UpdateEmptyState()
    {
        var empty = _items.Count == 0;
        EmptyHint.Visibility = empty ? Visibility.Visible : Visibility.Collapsed;
        ItemsHost.Visibility = empty ? Visibility.Collapsed : Visibility.Visible;
    }

    private void OnSourceInitialized(object? sender, EventArgs e)
    {
        var handle = Handle;
        if (handle == IntPtr.Zero) return;

        var style = NativeMethods.GetWindowLong(handle, NativeMethods.GWL_EXSTYLE);
        style |= NativeMethods.WS_EX_TOOLWINDOW | NativeMethods.WS_EX_NOACTIVATE;
        NativeMethods.SetWindowLong(handle, NativeMethods.GWL_EXSTYLE, style);

        PositionAtTop();
        SetClickThrough(true);
    }

    private void OnDisplaySettingsChanged(object? sender, EventArgs e)
    {
        Dispatcher.BeginInvoke(PositionAtTop);
    }

    private void Item_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { DataContext: DockItem item })
        {
            LaunchRequested?.Invoke(item);
        }
    }

    private void Add_Click(object sender, RoutedEventArgs e) => EditRequested?.Invoke();

    private void Manage_Click(object sender, RoutedEventArgs e) => EditRequested?.Invoke();

    protected override void OnClosed(EventArgs e)
    {
        SystemEvents.DisplaySettingsChanged -= OnDisplaySettingsChanged;
        base.OnClosed(e);
    }
}
