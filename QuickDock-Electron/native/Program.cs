using Windows.Media.Control;
using System.Diagnostics;
using System.Text.Json;
using System.Text;
using System.IO;

Console.InputEncoding = Console.OutputEncoding = new UTF8Encoding(false);
GlobalSystemMediaTransportControlsSessionManager? manager = null;
var counters = new Dictionary<string, PerformanceCounter>();
var refresh = DateTime.MinValue;
int? GPU()
{
    try
    {
        if (DateTime.UtcNow >= refresh)
        {
            refresh = DateTime.UtcNow.AddSeconds(20);
            var names = new PerformanceCounterCategory("GPU Engine").GetInstanceNames()
                .Where(s => s.EndsWith("engtype_3D")).ToHashSet();
            foreach (var old in counters.Keys.Except(names).ToList())
            {
                counters[old].Dispose();
                counters.Remove(old);
            }
            foreach (var name in names)
                if (!counters.ContainsKey(name))
                    counters[name] = new PerformanceCounter("GPU Engine", "Utilization Percentage", name, true);
        }
        if (counters.Count == 0) return null;
        double usage = 0;
        foreach (var counter in counters.Values)
            try {usage += counter.NextValue();} catch (InvalidOperationException) {}
        return (int)Math.Clamp(Math.Round(usage), 0, 100);
    }
    catch {return null;}
}
while (await Console.In.ReadLineAsync() is string action)
{
    try
    {
        if (action == "gpu")
        {
            Console.WriteLine(JsonSerializer.Serialize(new {gpu=GPU()}));
            continue;
        }
        manager ??= await GlobalSystemMediaTransportControlsSessionManager.RequestAsync();
        var sessions = manager.GetSessions().Where(s =>
            Path.GetFileName(s.SourceAppUserModelId).Contains("QQMusic", StringComparison.OrdinalIgnoreCase));
        var session = sessions.OrderByDescending(s => s.GetPlaybackInfo()?.PlaybackStatus ==
            GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing).FirstOrDefault();
        if(session == null) { Console.WriteLine("{\"connected\":false}"); continue; }
        var playback=session.GetPlaybackInfo();
        bool playing=playback.PlaybackStatus==GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing;
        var accepted=action switch {
            "prev" => await session.TrySkipPreviousAsync(),
            "next" => await session.TrySkipNextAsync(),
            "toggle" => playback.Controls.IsPlayPauseToggleEnabled ? await session.TryTogglePlayPauseAsync()
                        : playing ? await session.TryPauseAsync() : await session.TryPlayAsync(),
            _ => true
        };
        var track=await session.TryGetMediaPropertiesAsync();
        Console.WriteLine(JsonSerializer.Serialize(new {connected=true,accepted,
            title=track.Title,artist=track.Artist,
            playing=session.GetPlaybackInfo().PlaybackStatus==GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing}));
    }
    catch {manager=null; Console.WriteLine("{\"error\":true}");}
}
