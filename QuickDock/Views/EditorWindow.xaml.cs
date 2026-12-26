using System.Collections.ObjectModel;
using System.ComponentModel;
using System.IO;
using System.Runtime.CompilerServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using Microsoft.Win32;
using QuickDock.Models;
using QuickDock.Services;

namespace QuickDock.Views;

public partial class EditorWindow : Window, INotifyPropertyChanged
{
    public sealed record TypeOption(EntryType Value, string Label);

    public static IReadOnlyList<TypeOption> TypeOptions { get; } = new[]
    {
        new TypeOption(EntryType.App, "应用"),
        new TypeOption(EntryType.Folder, "文件夹"),
        new TypeOption(EntryType.Url, "网页"),
        new TypeOption(EntryType.Command, "命令")
    };

    private static readonly Brush OkBrush = new SolidColorBrush(Color.FromRgb(0x0A, 0x8B, 0x55));
    private static readonly Brush BadBrush = new SolidColorBrush(Color.FromRgb(0xD9, 0x3B, 0x30));

    private DockItem? _selected;

    public EditorWindow(IEnumerable<DockItem> items)
    {
        Draft = new ObservableCollection<DockItem>(items.Select(item => item.Clone()));
        InitializeComponent();
        DataContext = this;

        Draft.CollectionChanged += (_, _) => UpdateFooter();
        if (Draft.Count > 0) List.SelectedIndex = 0;
        UpdateFooter();
    }

    public ObservableCollection<DockItem> Draft { get; }

    public event Action<List<DockItem>>? Saved;

    public DockItem? Selected
    {
        get => _selected;
        set
        {
            if (ReferenceEquals(_selected, value)) return;
            _selected = value;
            OnPropertyChanged();
            OnPropertyChanged(nameof(HasSelection));
            UpdateHint();
        }
    }

    public bool HasSelection => Selected != null;

    private void List_SelectionChanged(object sender, SelectionChangedEventArgs e)
        => Selected = List.SelectedItem as DockItem;

    private void Type_Changed(object sender, SelectionChangedEventArgs e)
        => UpdateHint();

    private void Target_Changed(object sender, TextChangedEventArgs e)
        => UpdateHint();

    private void Add_Click(object sender, RoutedEventArgs e)
    {
        if (Draft.Count >= DockWindow.MaxItems)
        {
            MessageBox.Show(this, $"最多添加 {DockWindow.MaxItems} 个入口。", "QuickDock",
                MessageBoxButton.OK, MessageBoxImage.Information);
            return;
        }

        var item = new DockItem { Name = "新入口", Type = EntryType.App, Target = "" };
        Draft.Add(item);
        List.SelectedItem = item;
        List.ScrollIntoView(item);
        NameBox.Focus();
        NameBox.SelectAll();
    }

    private void Delete_Click(object sender, RoutedEventArgs e)
    {
        if (Selected == null) return;

        var index = Draft.IndexOf(Selected);
        Draft.Remove(Selected);

        if (Draft.Count == 0)
        {
            Selected = null;
            return;
        }

        List.SelectedIndex = Math.Min(index, Draft.Count - 1);
    }

    private void Up_Click(object sender, RoutedEventArgs e) => MoveSelected(-1);

    private void Down_Click(object sender, RoutedEventArgs e) => MoveSelected(1);

    private void MoveSelected(int offset)
    {
        if (Selected == null) return;

        var index = Draft.IndexOf(Selected);
        var target = index + offset;
        if (index < 0 || target < 0 || target >= Draft.Count) return;

        Draft.Move(index, target);
        List.SelectedItem = Selected;
        List.ScrollIntoView(Selected);
    }

    private void BrowseTarget_Click(object sender, RoutedEventArgs e)
    {
        if (Selected == null) return;

        if (Selected.Type == EntryType.Url)
        {
            MessageBox.Show(this, "网页入口直接填写网址即可，例如 https://example.com。", "QuickDock",
                MessageBoxButton.OK, MessageBoxImage.Information);
            return;
        }

        if (Selected.Type == EntryType.Folder)
        {
            var folderDialog = new OpenFolderDialog
            {
                Title = "选择文件夹",
                InitialDirectory = SafeInitialDirectory(Selected.Target)
            };
            if (folderDialog.ShowDialog(this) == true)
            {
                Selected.Target = folderDialog.FolderName;
            }

            return;
        }

        var fileDialog = new OpenFileDialog
        {
            Title = "选择程序",
            Filter = "程序 (*.exe)|*.exe|所有文件 (*.*)|*.*",
            CheckFileExists = true
        };

        if (fileDialog.ShowDialog(this) == true)
        {
            Selected.Target = fileDialog.FileName;
            if (string.IsNullOrWhiteSpace(Selected.Name) || Selected.Name == "新入口")
            {
                Selected.Name = Path.GetFileNameWithoutExtension(fileDialog.FileName);
            }
        }
    }

    private void BrowseWorkingDirectory_Click(object sender, RoutedEventArgs e)
    {
        if (Selected == null) return;

        var dialog = new OpenFolderDialog
        {
            Title = "选择工作目录",
            InitialDirectory = SafeInitialDirectory(Selected.WorkingDirectory)
        };

        if (dialog.ShowDialog(this) == true)
        {
            Selected.WorkingDirectory = dialog.FolderName;
        }
    }

    private void Save_Click(object sender, RoutedEventArgs e)
    {
        foreach (var item in Draft)
        {
            item.Name = (item.Name ?? "").Trim();
            item.Target = (item.Target ?? "").Trim();
            item.Arguments = (item.Arguments ?? "").Trim();
            item.WorkingDirectory = (item.WorkingDirectory ?? "").Trim();

            if (item.Name.Length == 0)
            {
                item.Name = DeriveName(item);
            }
        }

        Saved?.Invoke(Draft.ToList());
        Close();
    }

    private void Cancel_Click(object sender, RoutedEventArgs e) => Close();

    private void UpdateHint()
    {
        if (Selected == null)
        {
            Hint.Text = "";
            return;
        }

        var error = Launcher.Validate(Selected);
        if (error == null)
        {
            Hint.Text = "目标有效";
            Hint.Foreground = OkBrush;
        }
        else
        {
            Hint.Text = "⚠ " + error;
            Hint.Foreground = BadBrush;
        }
    }

    private void UpdateFooter()
    {
        Footer.Text = $"共 {Draft.Count} 个入口，最多 {DockWindow.MaxItems} 个。";
    }

    private static string DeriveName(DockItem item)
    {
        var target = Launcher.Expand(item.Target);
        if (string.IsNullOrWhiteSpace(target)) return "新入口";

        try
        {
            switch (item.Type)
            {
                case EntryType.Url:
                    return Uri.TryCreate(target, UriKind.Absolute, out var uri) ? uri.Host : "网页";
                case EntryType.Folder:
                    var folderName = new DirectoryInfo(target).Name;
                    return string.IsNullOrWhiteSpace(folderName) ? target : folderName;
                default:
                    var fileName = Path.GetFileNameWithoutExtension(target);
                    return string.IsNullOrWhiteSpace(fileName) ? target : fileName;
            }
        }
        catch
        {
            return "入口";
        }
    }

    private static string SafeInitialDirectory(string? path)
    {
        var expanded = Launcher.Expand(path);
        try
        {
            if (!string.IsNullOrWhiteSpace(expanded) && Directory.Exists(expanded)) return expanded;
            if (!string.IsNullOrWhiteSpace(expanded) && File.Exists(expanded))
            {
                return Path.GetDirectoryName(expanded) ?? "";
            }
        }
        catch
        {
            // 忽略无效路径，交给对话框自己决定起始位置。
        }

        return "";
    }

    public event PropertyChangedEventHandler? PropertyChanged;

    private void OnPropertyChanged([CallerMemberName] string? name = null)
        => PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(name));
}
