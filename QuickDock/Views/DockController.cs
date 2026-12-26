using System.Diagnostics;
using System.Windows.Threading;
using QuickDock.Services;

namespace QuickDock.Views;

/// <summary>轮询光标，驱动 Dock 的唤出与收起。</summary>
public sealed class DockController : IDisposable
{
    private const int DwellMs = 150;
    private const int StationaryWindowMs = 100;
    private const double StationaryLimitDip = 15;
    private const int HideDelayMs = 400;
    private const int CooldownMs = 400;

    private readonly DockWindow _window;
    private readonly DispatcherTimer _timer;
    private readonly Stopwatch _clock = Stopwatch.StartNew();
    private readonly Queue<Sample> _samples = new();

    private TimeSpan? _dwellStart;
    private TimeSpan? _leftAt;
    private TimeSpan _hiddenAt;
    private bool _armed;
    private bool _shown;

    public DockController(DockWindow window)
    {
        _window = window;
        _timer = new DispatcherTimer(DispatcherPriority.Input)
        {
            Interval = TimeSpan.FromMilliseconds(33)
        };
        _timer.Tick += (_, _) => Tick();
    }

    public bool Suspended { get; private set; }

    public void Start()
    {
        _hiddenAt = _clock.Elapsed;
        _timer.Start();
    }

    public void SetSuspended(bool suspended)
    {
        Suspended = suspended;
        if (suspended) Hide();
    }

    /// <summary>立即收起（点击启动成功后调用）。</summary>
    public void HideNow() => Hide();

    public void Dispose()
    {
        _timer.Stop();
    }

    private void Tick()
    {
        if (Suspended) return;
        if (!_window.IsLoaded) return;
        if (!NativeMethods.GetCursorPos(out var point)) return;

        if (!_shown)
        {
            HandleHidden(point);
        }
        else
        {
            HandleShown(point);
        }
    }

    private void HandleHidden(NativeMethods.POINT point)
    {
        var inHotZone = _window.IsInHotZone(point);

        if (!_armed)
        {
            if (!inHotZone)
            {
                _armed = true;
                _hiddenAt = _clock.Elapsed;
            }

            ResetDwell();
            return;
        }

        if ((_clock.Elapsed - _hiddenAt).TotalMilliseconds < CooldownMs)
        {
            ResetDwell();
            return;
        }

        if (!inHotZone)
        {
            ResetDwell();
            return;
        }

        if (IsMouseDown() || IsFullscreenBlocked())
        {
            ResetDwell();
            return;
        }

        _dwellStart ??= _clock.Elapsed;
        RecordSample(point);

        if ((_clock.Elapsed - _dwellStart.Value).TotalMilliseconds < DwellMs) return;
        if (!IsStationary(point)) return;

        Show();
    }

    private void HandleShown(NativeMethods.POINT point)
    {
        if (_window.IsInDock(point))
        {
            _leftAt = null;
            return;
        }

        if (_leftAt == null)
        {
            _leftAt = _clock.Elapsed;
        }

        if ((_clock.Elapsed - _leftAt.Value).TotalMilliseconds >= HideDelayMs)
        {
            Hide();
        }
    }

    private void Show()
    {
        _shown = true;
        _leftAt = null;
        ResetDwell();
        _window.RefreshValidation();
        _window.ShowDock();
    }

    private void Hide()
    {
        if (!_shown) return;
        _shown = false;
        _armed = false;
        _hiddenAt = _clock.Elapsed;
        _leftAt = null;
        ResetDwell();
        _window.HideDock();
    }

    private void ResetDwell()
    {
        _dwellStart = null;
        _samples.Clear();
    }

    private void RecordSample(NativeMethods.POINT point)
    {
        var now = _clock.Elapsed;
        _samples.Enqueue(new Sample(now, point.X, point.Y));

        while (_samples.Count > 0 && (now - _samples.Peek().At).TotalMilliseconds > 600)
        {
            _samples.Dequeue();
        }
    }

    /// <summary>最近约 100ms 内光标是否基本没动。</summary>
    private bool IsStationary(NativeMethods.POINT point)
    {
        var now = _clock.Elapsed;
        Sample? reference = null;
        foreach (var sample in _samples)
        {
            if ((now - sample.At).TotalMilliseconds >= StationaryWindowMs)
            {
                reference = sample;
            }
        }

        if (reference is null) return false;

        var limit = StationaryLimitDip * _window.DpiScale;
        var dx = point.X - reference.Value.X;
        var dy = point.Y - reference.Value.Y;
        return dx * dx + dy * dy <= limit * limit;
    }

    private static bool IsMouseDown()
        => (NativeMethods.GetAsyncKeyState(NativeMethods.VK_LBUTTON) & 0x8000) != 0;

    /// <summary>全屏应用、演示模式或锁屏时不唤出。</summary>
    private static bool IsFullscreenBlocked()
    {
        var result = NativeMethods.SHQueryUserNotificationState(out var state);
        if (result != 0) return false;

        // 1 未出现（锁屏/屏保）、2 忙碌、3 D3D 全屏、4 演示模式
        return state is >= 1 and <= 4;
    }

    private readonly record struct Sample(TimeSpan At, int X, int Y);
}
