using System.IO;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using QuickDock.Models;

namespace QuickDock.Services;

/// <summary>配置读写：原子写入 + 备份 + 损坏回退。</summary>
public sealed class ConfigStore
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        Converters = { new JsonStringEnumConverter(allowIntegerValues: false) }
    };

    private static readonly UTF8Encoding Utf8NoBom = new(false);
    private readonly object _gate = new();

    public ConfigStore()
    {
        var dir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
            "QuickDock");
        Directory.CreateDirectory(dir);
        DirectoryPath = dir;
        FilePath = Path.Combine(dir, "config.json");
    }

    public string DirectoryPath { get; }
    public string FilePath { get; }
    public string BackupPath => FilePath + ".bak";

    public List<DockItem> Load(out string? warning)
    {
        warning = null;
        if (!File.Exists(FilePath)) return new List<DockItem>();

        try
        {
            return Read(FilePath);
        }
        catch (Exception ex)
        {
            warning = "配置读取失败：" + ex.Message;
        }

        if (File.Exists(BackupPath))
        {
            try
            {
                var items = Read(BackupPath);
                warning = "主配置已损坏，已从备份恢复。";
                return items;
            }
            catch
            {
                // 备份也不可用，继续走空配置流程。
            }
        }

        try { File.Copy(FilePath, FilePath + ".corrupt", overwrite: true); }
        catch { /* 只是尽力保留现场 */ }

        warning = "配置已损坏且备份不可用，已使用空配置。";
        return new List<DockItem>();
    }

    /// <summary>保存配置，失败时返回错误信息。</summary>
    public string? Save(IReadOnlyList<DockItem> items)
    {
        lock (_gate)
        {
            var tempPath = FilePath + ".tmp";
            try
            {
                var config = new AppConfig { Version = 1, Items = items.ToList() };
                var json = JsonSerializer.Serialize(config, JsonOptions);
                File.WriteAllText(tempPath, json, Utf8NoBom);

                if (File.Exists(FilePath))
                {
                    File.Replace(tempPath, FilePath, BackupPath, ignoreMetadataErrors: true);
                }
                else
                {
                    File.Move(tempPath, FilePath, overwrite: true);
                }

                return null;
            }
            catch (Exception ex)
            {
                try { if (File.Exists(tempPath)) File.Delete(tempPath); } catch { }
                return "保存失败：" + ex.Message;
            }
        }
    }

    private static List<DockItem> Read(string path)
    {
        var json = File.ReadAllText(path, Utf8NoBom);
        var config = JsonSerializer.Deserialize<AppConfig>(json, JsonOptions);
        var items = config?.Items ?? new List<DockItem>();
        foreach (var item in items)
        {
            if (string.IsNullOrWhiteSpace(item.Id)) item.Id = Guid.NewGuid().ToString("N");
            item.Name ??= "";
            item.Target ??= "";
            item.Arguments ??= "";
            item.WorkingDirectory ??= "";
        }

        return items;
    }
}
