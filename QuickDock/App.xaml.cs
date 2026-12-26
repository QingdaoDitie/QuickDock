using System.Diagnostics;
using System.Windows;
using System.Windows.Threading;
using QuickDock.Models;
using QuickDock.Services;
using QuickDock.Views;
using Forms = System.Windows.Forms;

namespace QuickDock;

public partial class App : Application
{
    private Mutex? _mutex;
    private ConfigStore _store = null!;
    private List<DockItem> _items = new();
    private DockWindow _dock = null!;
    private DockController _controller = null!;
    private Forms.NotifyIcon? _tray;
    private EditorWindow? _editor;
    private bool _exiting;

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);

        _mutex = new Mutex(true, @"Local\QuickDock.SingleInstance", out var createdNew);
        if (!createdNew)
        {
            MessageBox.Show("QuickDock 已经在运行。", "QuickDock", MessageBoxButton.OK, MessageBoxImage.Information);
            Shutdown();
            return;
        }

        DispatcherUnhandledException += (_, args) =>
        {
            args.Handled = true;
            ToastWindow.ShowMessage("发生未预期的错误：" + args.Exception.Message);
        };

        _store = new ConfigStore();
        _items = _store.Load(out var configWarning);

        _dock = new DockWindow();
        _dock.SetItems(_items);
        _dock.LaunchRequested += OnLaunchRequested;
        _dock.EditRequested += OpenEditor;
        _dock.Show();
        _dock.PositionAtTop();

        _controller = new DockController(_dock);
        _controller.Start();

        CreateTray();

        if (configWarning != null)
        {
            Dispatcher.BeginInvoke(() => ToastWindow.ShowMessage(configWarning), DispatcherPriority.ApplicationIdle);
        }
        else if (_items.Count == 0)
        {
            Dispatcher.BeginInvoke(() => ToastWindow.ShowMessage("右键托盘图标 → 添加入口"), DispatcherPriority.ApplicationIdle);
        }
    }

    private void CreateTray()
    {
        _tray = new Forms.NotifyIcon
        {
            Icon = TrayIconFactory.Create(),
            Text = "QuickDock 快捷启动栏",
            Visible = true
        };

        var menu = new Forms.ContextMenuStrip();

        var addItem = new Forms.ToolStripMenuItem("添加入口");
        addItem.Click += (_, _) => OpenEditor();
        menu.Items.Add(addItem);

        var manageItem = new Forms.ToolStripMenuItem("管理入口");
        manageItem.Click += (_, _) => OpenEditor();
        menu.Items.Add(manageItem);

        var openFolderItem = new Forms.ToolStripMenuItem("打开配置目录");
        openFolderItem.Click += (_, _) => OpenConfigFolder();
        menu.Items.Add(openFolderItem);

        menu.Items.Add(new Forms.ToolStripSeparator());

        var exitItem = new Forms.ToolStripMenuItem("退出");
        exitItem.Click += (_, _) => ExitApplication();
        menu.Items.Add(exitItem);

        _tray.ContextMenuStrip = menu;
        _tray.DoubleClick += (_, _) => OpenEditor();
    }

    private void OnLaunchRequested(DockItem item)
    {
        var error = Launcher.Launch(item);
        _dock.RefreshValidation();

        if (error != null)
        {
            ToastWindow.ShowMessage(error);
            return;
        }

        _controller.HideNow();
    }

    private void OpenEditor()
    {
        if (_editor is { IsVisible: true })
        {
            _editor.Activate();
            return;
        }

        _controller.SetSuspended(true);

        _editor = new EditorWindow(_items);
        _editor.Saved += OnEditorSaved;
        _editor.Closed += (_, _) =>
        {
            _controller.SetSuspended(false);
            _editor = null;
        };

        _editor.Show();
        _editor.Activate();
    }

    private void OnEditorSaved(List<DockItem> items)
    {
        _items = items;

        var error = _store.Save(_items);
        if (error != null)
        {
            ToastWindow.ShowMessage(error);
        }

        _dock.SetItems(_items);
    }

    private void OpenConfigFolder()
    {
        try
        {
            Process.Start(new ProcessStartInfo
            {
                FileName = _store.DirectoryPath,
                UseShellExecute = true
            });
        }
        catch (Exception ex)
        {
            ToastWindow.ShowMessage("打开配置目录失败：" + ex.Message);
        }
    }

    private void ExitApplication()
    {
        if (_exiting) return;
        _exiting = true;

        Shutdown();
    }

    protected override void OnExit(ExitEventArgs e)
    {
        _controller?.Dispose();

        if (_tray != null)
        {
            _tray.Visible = false;
            _tray.Dispose();
            _tray = null;
        }

        _editor?.Close();
        _dock?.Close();

        if (_mutex != null)
        {
            try { _mutex.ReleaseMutex(); } catch { }
            _mutex.Dispose();
            _mutex = null;
        }

        base.OnExit(e);
    }
}
