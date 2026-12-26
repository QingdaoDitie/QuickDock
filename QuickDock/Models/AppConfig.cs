using System.Text.Json.Serialization;

namespace QuickDock.Models;

public sealed class AppConfig
{
    public int Version { get; set; } = 1;

    [JsonPropertyName("items")]
    public List<DockItem> Items { get; set; } = new();
}
