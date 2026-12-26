using System.ComponentModel;
using System.IO;
using System.Runtime.CompilerServices;
using System.Text.Json.Serialization;

namespace QuickDock.Models;

public enum EntryType
{
    App,
    Folder,
    Url,
    Command
}

/// <summary>启动栏上的一个入口。</summary>
public sealed class DockItem : INotifyPropertyChanged
{
    private string _name = "";
    private string _target = "";
    private EntryType _type = EntryType.App;
    private string _arguments = "";
    private string _workingDirectory = "";
    private bool _isMissing;
    private string? _error;

    public string Id { get; set; } = Guid.NewGuid().ToString("N");

    public EntryType Type
    {
        get => _type;
        set
        {
            if (_type == value) return;
            _type = value;
            OnChanged();
            OnChanged(nameof(TypeLabel));
            OnChanged(nameof(Initial));
            OnChanged(nameof(DisplayText));
        }
    }

    public string Name
    {
        get => _name;
        set
        {
            if (_name == value) return;
            _name = value;
            OnChanged();
            OnChanged(nameof(DisplayText));
            OnChanged(nameof(Initial));
        }
    }

    public string Target
    {
        get => _target;
        set
        {
            if (_target == value) return;
            _target = value;
            OnChanged();
            OnChanged(nameof(DisplayText));
            OnChanged(nameof(Initial));
        }
    }

    public string Arguments
    {
        get => _arguments;
        set { if (_arguments == value) return; _arguments = value; OnChanged(); }
    }

    public string WorkingDirectory
    {
        get => _workingDirectory;
        set { if (_workingDirectory == value) return; _workingDirectory = value; OnChanged(); }
    }

    [JsonIgnore]
    public bool IsMissing
    {
        get => _isMissing;
        set
        {
            if (_isMissing == value) return;
            _isMissing = value;
            OnChanged();
            OnChanged(nameof(TipText));
        }
    }

    [JsonIgnore]
    public string? Error
    {
        get => _error;
        set { _error = value; OnChanged(); OnChanged(nameof(TipText)); }
    }

    [JsonIgnore]
    public string DisplayText => string.IsNullOrWhiteSpace(Name) ? Target : Name;

    [JsonIgnore]
    public string TypeLabel => Type switch
    {
        EntryType.App => "应用",
        EntryType.Folder => "文件夹",
        EntryType.Url => "网页",
        _ => "命令"
    };

    [JsonIgnore]
    public string TipText
    {
        get
        {
            var tip = DisplayText;
            if (!string.IsNullOrWhiteSpace(Target)) tip += Environment.NewLine + Target;
            if (IsMissing && !string.IsNullOrWhiteSpace(Error)) tip += Environment.NewLine + "⚠ " + Error;
            return tip;
        }
    }

    /// <summary>入口图标上的首字。名称优先，其次按类型从目标推断。</summary>
    [JsonIgnore]
    public string Initial
    {
        get
        {
            var source = Name?.Trim();
            if (string.IsNullOrEmpty(source))
            {
                var target = (Target ?? "").Trim();
                if (Type == EntryType.Url)
                {
                    source = Uri.TryCreate(target, UriKind.Absolute, out var uri) ? uri.Host : target;
                }
                else
                {
                    try { source = Path.GetFileNameWithoutExtension(target); }
                    catch { source = target; }
                }
            }

            source = (source ?? "").Trim();
            if (source.Length == 0) return "?";
            return char.ToUpperInvariant(source[0]).ToString();
        }
    }

    public DockItem Clone() => new()
    {
        Id = Id,
        Type = Type,
        Name = Name,
        Target = Target,
        Arguments = Arguments,
        WorkingDirectory = WorkingDirectory
    };

    public event PropertyChangedEventHandler? PropertyChanged;

    private void OnChanged([CallerMemberName] string? name = null)
        => PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(name));
}
