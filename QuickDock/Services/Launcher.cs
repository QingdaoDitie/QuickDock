using System.Diagnostics;
using System.IO;
using QuickDock.Models;

namespace QuickDock.Services;

public static class Launcher
{
    /// <summary>校验入口目标，返回 null 表示可用。</summary>
    public static string? Validate(DockItem item)
    {
        var target = Expand(item.Target);
        if (string.IsNullOrWhiteSpace(target)) return "目标为空";

        return item.Type switch
        {
            EntryType.App => File.Exists(target)
                ? null
                : Path.IsPathRooted(target) ? $"找不到程序：{target}" : null,
            EntryType.Folder => Directory.Exists(target) ? null : $"找不到文件夹：{target}",
            EntryType.Url => IsWebUrl(target) ? null : "网页地址无效",
            EntryType.Command => Path.IsPathRooted(target) && !File.Exists(target)
                ? $"找不到命令：{target}"
                : null,
            _ => null
        };
    }

    /// <summary>执行入口，返回 null 表示成功，否则是错误信息。</summary>
    public static string? Launch(DockItem item)
    {
        var error = Validate(item);
        if (error != null) return error;

        try
        {
            var psi = new ProcessStartInfo
            {
                FileName = Expand(item.Target),
                UseShellExecute = true
            };

            if (!string.IsNullOrWhiteSpace(item.Arguments))
            {
                psi.Arguments = item.Arguments;
            }

            var workingDirectory = Expand(item.WorkingDirectory);
            if (!string.IsNullOrWhiteSpace(workingDirectory) && Directory.Exists(workingDirectory))
            {
                psi.WorkingDirectory = workingDirectory;
            }

            Process.Start(psi);
            return null;
        }
        catch (Exception ex)
        {
            return "启动失败：" + ex.Message;
        }
    }

    public static string Expand(string? value)
        => Environment.ExpandEnvironmentVariables((value ?? "").Trim());

    private static bool IsWebUrl(string target)
        => Uri.TryCreate(target, UriKind.Absolute, out var uri)
           && (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps);
}
