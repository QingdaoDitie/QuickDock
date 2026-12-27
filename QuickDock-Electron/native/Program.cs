using Windows.Media.Control;
using System.Diagnostics;
using System.Text.Json;
using System.Text;
using System.IO;

Console.InputEncoding = Console.OutputEncoding = new UTF8Encoding(false);
GlobalSystemMediaTransportControlsSessionManager? manager = null;
var counters = new Dictionary<string, PerformanceCounter>();
var refresh = DateTime.MinValue;
GlobalSystemMediaTransportControlsSession? selected = null;
string trackId = "";
DateTimeOffset soughtAt = DateTimeOffset.MinValue;
double soughtPosition = 0;
string? lastTrack = null, artwork = null;
string Label(string id)
{
    var name = Path.GetFileNameWithoutExtension(id.Split('!').Last());
    return id.ToLowerInvariant() switch {
        var x when x.Contains("qqmusic") => "QQ 音乐",
        var x when x.Contains("cloudmusic") => "网易云音乐",
        var x when x.Contains("spotify") => "Spotify",
        var x when x.Contains("applemusic") => "Apple Music",
        var x when x.Contains("msedge") => "Edge",
        var x when x.Contains("chrome") => "Chrome",
        var x when x.Contains("zunemusic") => "媒体播放器",
        _ => name
    };
}
async Task<string?> Cover(Windows.Storage.Streams.IRandomAccessStreamReference? thumbnail)
{
    if (thumbnail == null) return null;
    using var input = await thumbnail.OpenReadAsync();
    if (input.Size == 0 || input.Size > 8*1024*1024) return null;
    var decoder = await Windows.Graphics.Imaging.BitmapDecoder.CreateAsync(input);
    if ((long)decoder.PixelWidth * decoder.PixelHeight > 24000000) return null;
    var size = Math.Min(1.0, 144.0 / Math.Max(decoder.PixelWidth, decoder.PixelHeight));
    var transform = new Windows.Graphics.Imaging.BitmapTransform {
        ScaledWidth = (uint)Math.Max(1, decoder.PixelWidth * size),
        ScaledHeight = (uint)Math.Max(1, decoder.PixelHeight * size)
    };
    using var pixels = await decoder.GetSoftwareBitmapAsync(Windows.Graphics.Imaging.BitmapPixelFormat.Bgra8,
        Windows.Graphics.Imaging.BitmapAlphaMode.Ignore, transform,
        Windows.Graphics.Imaging.ExifOrientationMode.IgnoreExifOrientation,
        Windows.Graphics.Imaging.ColorManagementMode.DoNotColorManage);
    using var output = new Windows.Storage.Streams.InMemoryRandomAccessStream();
    var encoder = await Windows.Graphics.Imaging.BitmapEncoder.CreateAsync(Windows.Graphics.Imaging.BitmapEncoder.JpegEncoderId, output);
    encoder.SetSoftwareBitmap(pixels);
    await encoder.FlushAsync();
    using var reader = new Windows.Storage.Streams.DataReader(output.GetInputStreamAt(0));
    var bytes = new byte[(int)output.Size];
    await reader.LoadAsync((uint)bytes.Length);
    reader.ReadBytes(bytes);
    return "data:image/jpeg;base64," + Convert.ToBase64String(bytes);
}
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
        var sessions = manager.GetSessions().ToList();
        if (sessions.Count == 0) {
            selected = null;
            lastTrack = artwork = null;
            Console.WriteLine("{\"connected\":false}");
            continue;
        }
        var current = manager.GetCurrentSession();
        bool Playing(GlobalSystemMediaTransportControlsSession s) =>
            s.GetPlaybackInfo()?.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing;
        var automatic = sessions.OrderByDescending(Playing)
            .ThenByDescending(s => s == current).First();
        if (selected != null && !sessions.Contains(selected))
            selected = sessions.FirstOrDefault(s => s.SourceAppUserModelId == selected.SourceAppUserModelId);
        if (sessions.Count == 1) selected = null;
        if (action == "source" && sessions.Count > 1) {
            // Start with the next session, then cycle back to automatic selection.
            var ordered = sessions.Where(s => s != automatic).Append(automatic).ToList();
            var i = selected == null ? -1 : ordered.IndexOf(selected);
            selected = i + 1 < ordered.Count ? ordered[i + 1] : null;
        }
        var session = selected ?? automatic;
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
        playback = session.GetPlaybackInfo();
        playing = Playing(session);
        var timeline = session.GetTimelineProperties();
        double duration = (timeline.EndTime - timeline.StartTime).TotalSeconds;
        if (duration <= 0 || duration > 86400) duration = 0;
        var rate = playback.PlaybackRate ?? 1;
        var elapsed = (DateTimeOffset.UtcNow - timeline.LastUpdatedTime).TotalSeconds;
        double position = (timeline.Position - timeline.StartTime).TotalSeconds;
        if (playing && elapsed > 0 && elapsed < duration) position += elapsed * rate;
        position = Math.Clamp(position, 0, duration);
        var key = $"{session.SourceAppUserModelId}\n{track.Title}\n{track.Artist}\n{track.AlbumTitle}";
        if (lastTrack != key) {
            lastTrack = key;
            soughtAt = DateTimeOffset.MinValue;
            trackId = Guid.NewGuid().ToString("N");
            artwork = null;
            try { artwork = await Cover(track.Thumbnail).WaitAsync(TimeSpan.FromMilliseconds(1200)); } catch {}
        }
        bool qqSeek = !playback.Controls.IsPlaybackPositionEnabled && Label(session.SourceAppUserModelId) == "QQ 音乐";
        bool canSeek = duration > 0 && (playback.Controls.IsPlaybackPositionEnabled || qqSeek);
        // QQ Music can keep publishing the pre-seek timestamp for several seconds.
        if (timeline.LastUpdatedTime < soughtAt && (DateTimeOffset.UtcNow-soughtAt).TotalSeconds < 7)
            position = Math.Clamp(soughtPosition + (playing ? (DateTimeOffset.UtcNow-soughtAt).TotalSeconds * rate : 0), 0, duration);
        if (action.StartsWith("seek:")) {
            accepted = false;
            var parts = action.Split(':');
            if (canSeek && parts.Length == 3 && parts[1] == trackId && int.TryParse(parts[2],out var ms)
                && ms >= 0 && ms <= Math.Ceiling(duration * 1000)) {
                var goal = Math.Min(duration, ms / 1000.0);
                accepted = qqSeek
                    ? QQSeek.Seek(track.Title, goal/duration, position/duration)
                    : await session.TryChangePlaybackPositionAsync((timeline.StartTime + TimeSpan.FromSeconds(goal)).Ticks);
                if (accepted) {
                    soughtAt = DateTimeOffset.UtcNow;
                    position = soughtPosition = goal;
                }
            }
        }
        Console.WriteLine(JsonSerializer.Serialize(new {connected=true,accepted,trackId,canSeek,qqSeek,
            title=track.Title,artist=track.Artist,source=Label(session.SourceAppUserModelId),
            sources=sessions.Count, automatic=selected == null, artwork, duration, position, rate,
            canPrev=playback.Controls.IsPreviousEnabled,canNext=playback.Controls.IsNextEnabled,
            canToggle=playback.Controls.IsPlayPauseToggleEnabled || (playing ? playback.Controls.IsPauseEnabled : playback.Controls.IsPlayEnabled),
            playing}));
    }
    catch {manager=null; Console.WriteLine("{\"error\":true}");}
}
