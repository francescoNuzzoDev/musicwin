// MusicWin.Media: the bridge between Windows' media sessions and the Electron app.
//
// stdout: one JSON object per line
//   {"type":"state","current":"<id>","sessions":[...]}      whenever something changes
//   {"type":"art","key":"<hash>","mime":"image/jpeg","data":"<base64>"}   once per cover
// stdin: one JSON command per line
//   {"cmd":"toggle"|"play"|"pause"|"next"|"prev","id":"<id>"}
//   {"cmd":"seek","id":"<id>","position":<seconds>}
//   {"cmd":"shuffle","id":"<id>","on":true}  {"cmd":"repeat","id":"<id>","mode":"none"|"track"|"list"}
//   {"cmd":"focus","id":"<id>"}   brings the player's window (in a browser: its tab) to the front
// The helper exits when stdin closes (the app quit or crashed).
using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Windows.ApplicationModel;
using Windows.Media;
using Windows.Media.Control;
using Windows.Storage.Streams;

namespace MusicWin.Media;

static class Program
{
    const int TickMs = 500;
    const int ArtAttempts = 8; // the cover often arrives a moment after the title
    const int ArtRetryEvery = 4; // after that, while it is still missing: every 2 s
    // A player that hangs (a browser tab closing, an app frozen) can leave a WinRT call
    // pending forever, and with it the whole loop: the title and cover would stay put.
    const int CallTimeoutMs = 3000;
    const int StallExitMs = 20000; // the loop stuck anyway: exit, the app starts a new helper

    static GlobalSystemMediaTransportControlsSessionManager manager = null!;
    static readonly AutoResetEvent Wake = new(false);
    static readonly object OutLock = new();
    static readonly Dictionary<string, Tracked> Sessions = new();
    static readonly Dictionary<string, string> AppNames = new();
    static readonly HashSet<string> SentArt = new();
    static string lastState = "";
    static long lastPass = Environment.TickCount64;

    sealed class Tracked
    {
        public required GlobalSystemMediaTransportControlsSession Session;
        public required string Id;
        public required string Aumid;
        public string Title = "", Artist = "", Album = "", AlbumArtist = "";
        public int Track;
        public string Type = "unknown";
        public string TrackKey = "";
        public string ArtKey = "";
        public int ArtTries;
    }

    static async Task<int> Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        Console.InputEncoding = new UTF8Encoding(false);

        try
        {
            manager = await GlobalSystemMediaTransportControlsSessionManager.RequestAsync();
        }
        catch (Exception ex)
        {
            Emit(w => { w.WriteString("type", "error"); w.WriteString("message", ex.Message); });
            return 1;
        }
        manager.SessionsChanged += (_, _) => Wake.Set();
        manager.CurrentSessionChanged += (_, _) => Wake.Set();

        var stdin = new Thread(ReadCommands) { IsBackground = true, Name = "stdin" };
        stdin.Start();
        var watchdog = new Thread(() =>
        {
            while (true)
            {
                Thread.Sleep(2000);
                if (Environment.TickCount64 - Interlocked.Read(ref lastPass) > StallExitMs)
                {
                    Console.Error.WriteLine("media loop stalled: restarting");
                    Environment.Exit(3);
                }
            }
        }) { IsBackground = true, Name = "watchdog" };
        watchdog.Start();

        while (true)
        {
            try
            {
                await Refresh();
            }
            catch (Exception ex)
            {
                Log(ex);
            }
            Interlocked.Exchange(ref lastPass, Environment.TickCount64);
            Wake.WaitOne(TickMs);
        }
    }

    // ---------- state ----------

    static async Task Refresh()
    {
        var list = manager.GetSessions();
        var current = manager.GetCurrentSession();
        string? currentId = null;
        var seen = new HashSet<string>();
        var counts = new Dictionary<string, int>();

        foreach (var s in list)
        {
            string aumid = s.SourceAppUserModelId ?? "";
            // Two sessions of the same app (two browser tabs) get #2, #3...
            counts[aumid] = counts.GetValueOrDefault(aumid) + 1;
            string id = counts[aumid] == 1 ? aumid : $"{aumid}#{counts[aumid]}";
            seen.Add(id);
            Tracked? t;
            lock (Sessions)
            {
                if (!Sessions.TryGetValue(id, out t))
                {
                    t = new Tracked { Session = s, Id = id, Aumid = aumid };
                    Sessions[id] = t;
                }
                t.Session = s;
            }
            if (current != null && currentId == null && s.SourceAppUserModelId == current.SourceAppUserModelId) currentId = id;
            await UpdateProperties(t);
        }
        lock (Sessions)
        {
            foreach (var gone in Sessions.Keys.Where(k => !seen.Contains(k)).ToList()) Sessions.Remove(gone);
        }

        string state = BuildState(currentId);
        if (state == lastState) return;
        lastState = state;
        WriteLine(state);
    }

    static async Task UpdateProperties(Tracked t)
    {
        GlobalSystemMediaTransportControlsSessionMediaProperties? p;
        try
        {
            p = await Timed(t.Session.TryGetMediaPropertiesAsync().AsTask());
        }
        catch
        {
            return; // the app is closing: keep what we had until the session disappears
        }
        if (p == null) return; // no answer this time: keep what we had, ask again at the next tick

        t.Title = p.Title ?? "";
        t.Artist = p.Artist ?? "";
        t.Album = p.AlbumTitle ?? "";
        t.AlbumArtist = p.AlbumArtist ?? "";
        t.Track = p.TrackNumber;
        t.Type = p.PlaybackType switch
        {
            MediaPlaybackType.Music => "music",
            MediaPlaybackType.Video => "video",
            MediaPlaybackType.Image => "image",
            _ => "unknown",
        };

        string trackKey = $"{t.Title}\u0001{t.Artist}\u0001{t.Album}";
        if (trackKey != t.TrackKey)
        {
            t.TrackKey = trackKey;
            t.ArtKey = "";
            t.ArtTries = 0;
        }
        // Right after a track change the app may still hand out the previous cover, or none:
        // read it for a few ticks, then, while it is still missing, every few ticks
        t.ArtTries++;
        if (t.ArtTries <= ArtAttempts || (t.ArtKey == "" && t.ArtTries % ArtRetryEvery == 0))
        {
            string? key = await ReadArt(p.Thumbnail);
            if (key != null) t.ArtKey = key;
        }
    }

    static async Task<string?> ReadArt(IRandomAccessStreamReference? thumb)
    {
        if (thumb == null) return null;
        try
        {
            using var stream = await Timed(thumb.OpenReadAsync().AsTask());
            if (stream == null) return null;
            ulong size = stream.Size;
            if (size == 0 || size > 8_000_000) return null;
            using var reader = new DataReader(stream.GetInputStreamAt(0));
            if (await Timed(reader.LoadAsync((uint)size).AsTask()) != (uint)size) return null;
            var bytes = new byte[size];
            reader.ReadBytes(bytes);
            string key = Convert.ToHexString(SHA1.HashData(bytes))[..16];
            if (SentArt.Add(key))
            {
                string b64 = Convert.ToBase64String(bytes);
                string mime = Mime(bytes);
                Emit(w =>
                {
                    w.WriteString("type", "art");
                    w.WriteString("key", key);
                    w.WriteString("mime", mime);
                    w.WriteString("data", b64);
                });
            }
            return key;
        }
        catch (Exception ex)
        {
            if (Environment.GetEnvironmentVariable("MUSICWIN_DEBUG") == "1") Log(ex);
            return null;
        }
    }

    // The result, or default if the call has not answered in time (it is left to finish on its own)
    static async Task<T?> Timed<T>(Task<T> task)
    {
        try
        {
            return await task.WaitAsync(TimeSpan.FromMilliseconds(CallTimeoutMs));
        }
        catch (TimeoutException)
        {
            if (Environment.GetEnvironmentVariable("MUSICWIN_DEBUG") == "1") Console.Error.WriteLine("media call timed out");
            _ = task.ContinueWith(r => r.Exception, TaskContinuationOptions.OnlyOnFaulted);
            return default;
        }
    }

    static string Mime(byte[] b)
    {
        if (b.Length > 4 && b[0] == 0x89 && b[1] == 0x50) return "image/png";
        if (b.Length > 2 && b[0] == 0x42 && b[1] == 0x4d) return "image/bmp";
        if (b.Length > 12 && Encoding.ASCII.GetString(b, 8, 4) == "WEBP") return "image/webp";
        if (b.Length > 3 && b[0] == 0x47 && b[1] == 0x49) return "image/gif";
        return "image/jpeg";
    }

    static string BuildState(string? currentId)
    {
        using var ms = new MemoryStream();
        using (var w = new Utf8JsonWriter(ms))
        {
            w.WriteStartObject();
            w.WriteString("type", "state");
            if (currentId != null) w.WriteString("current", currentId); else w.WriteNull("current");
            w.WriteStartArray("sessions");
            foreach (var t in Sessions.Values) WriteSession(w, t);
            w.WriteEndArray();
            w.WriteEndObject();
        }
        return Encoding.UTF8.GetString(ms.ToArray());
    }

    static void WriteSession(Utf8JsonWriter w, Tracked t)
    {
        w.WriteStartObject();
        w.WriteString("id", t.Id);
        w.WriteString("aumid", t.Aumid);
        w.WriteString("app", AppName(t.Aumid));
        w.WriteString("title", t.Title);
        w.WriteString("artist", t.Artist);
        w.WriteString("album", t.Album);
        w.WriteString("albumArtist", t.AlbumArtist);
        w.WriteNumber("track", t.Track);
        w.WriteString("type", t.Type);
        if (t.ArtKey != "") w.WriteString("art", t.ArtKey); else w.WriteNull("art");

        try
        {
            var pb = t.Session.GetPlaybackInfo();
            w.WriteString("status", pb.PlaybackStatus switch
            {
                GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing => "playing",
                GlobalSystemMediaTransportControlsSessionPlaybackStatus.Paused => "paused",
                GlobalSystemMediaTransportControlsSessionPlaybackStatus.Stopped => "stopped",
                GlobalSystemMediaTransportControlsSessionPlaybackStatus.Changing => "changing",
                GlobalSystemMediaTransportControlsSessionPlaybackStatus.Opened => "opened",
                _ => "closed",
            });
            var c = pb.Controls;
            w.WriteBoolean("canPlay", c.IsPlayEnabled);
            w.WriteBoolean("canPause", c.IsPauseEnabled);
            w.WriteBoolean("canToggle", c.IsPlayPauseToggleEnabled);
            w.WriteBoolean("canNext", c.IsNextEnabled);
            w.WriteBoolean("canPrev", c.IsPreviousEnabled);
            w.WriteBoolean("canSeek", c.IsPlaybackPositionEnabled);
            w.WriteBoolean("canShuffle", c.IsShuffleEnabled);
            w.WriteBoolean("canRepeat", c.IsRepeatEnabled);
            w.WriteBoolean("shuffle", pb.IsShuffleActive == true);
            w.WriteString("repeat", pb.AutoRepeatMode switch
            {
                MediaPlaybackAutoRepeatMode.Track => "track",
                MediaPlaybackAutoRepeatMode.List => "list",
                _ => "none",
            });
        }
        catch
        {
            w.WriteString("status", "closed");
        }

        try
        {
            var tl = t.Session.GetTimelineProperties();
            double duration = (tl.EndTime - tl.StartTime).TotalSeconds;
            double position = (tl.Position - tl.StartTime).TotalSeconds;
            w.WriteNumber("duration", Math.Round(Math.Max(duration, 0), 2));
            w.WriteNumber("position", Math.Round(Math.Max(position, 0), 2));
            w.WriteNumber("updated", tl.LastUpdatedTime.ToUnixTimeMilliseconds());
        }
        catch
        {
            w.WriteNumber("duration", 0);
            w.WriteNumber("position", 0);
            w.WriteNumber("updated", 0);
        }
        w.WriteEndObject();
    }

    // "SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify" -> "Spotify", "chrome.exe" -> "Google Chrome"
    static string AppName(string aumid)
    {
        if (AppNames.TryGetValue(aumid, out var cached)) return cached;
        string name = "";
        try
        {
            if (aumid.Contains('!')) name = AppInfo.GetFromAppUserModelId(aumid).DisplayInfo.DisplayName;
        }
        catch
        {
            // not a packaged app
        }
        if (name == "")
        {
            try
            {
                string exe = Path.GetFileNameWithoutExtension(aumid);
                foreach (var proc in Process.GetProcessesByName(exe))
                {
                    try
                    {
                        string? desc = proc.MainModule?.FileVersionInfo.FileDescription;
                        if (!string.IsNullOrWhiteSpace(desc)) { name = desc.Trim(); break; }
                    }
                    catch
                    {
                        // access denied: try the next process
                    }
                    finally
                    {
                        proc.Dispose();
                    }
                }
            }
            catch
            {
                // leave it to the app's own table
            }
        }
        AppNames[aumid] = name;
        return name;
    }

    // ---------- commands ----------

    static void ReadCommands()
    {
        string? line;
        while ((line = Console.ReadLine()) != null)
        {
            try
            {
                using var doc = JsonDocument.Parse(line);
                var root = doc.RootElement;
                string cmd = root.GetProperty("cmd").GetString() ?? "";
                string id = root.TryGetProperty("id", out var idEl) ? idEl.GetString() ?? "" : "";
                Tracked? t;
                lock (Sessions)
                {
                    if (!Sessions.TryGetValue(id, out t)) continue;
                }
                if (cmd == "focus")
                {
                    string aumid = t.Aumid, title = t.Title;
                    Task.Run(() => Focus.Run(aumid, title)).ContinueWith(r => { if (r.Exception != null) Log(r.Exception); });
                    continue;
                }
                var s = t.Session;
                Task<bool> op = cmd switch
                {
                    "toggle" => s.TryTogglePlayPauseAsync().AsTask(),
                    "play" => s.TryPlayAsync().AsTask(),
                    "pause" => s.TryPauseAsync().AsTask(),
                    "next" => s.TrySkipNextAsync().AsTask(),
                    "prev" => s.TrySkipPreviousAsync().AsTask(),
                    "seek" => Seek(s, root.GetProperty("position").GetDouble()),
                    "shuffle" => s.TryChangeShuffleActiveAsync(root.GetProperty("on").GetBoolean()).AsTask(),
                    "repeat" => s.TryChangeAutoRepeatModeAsync(root.GetProperty("mode").GetString() switch
                    {
                        "track" => MediaPlaybackAutoRepeatMode.Track,
                        "list" => MediaPlaybackAutoRepeatMode.List,
                        _ => MediaPlaybackAutoRepeatMode.None,
                    }).AsTask(),
                    _ => Task.FromResult(false),
                };
                op.ContinueWith(_ => Wake.Set());
            }
            catch (Exception ex)
            {
                Log(ex);
            }
        }
        Environment.Exit(0);
    }

    static Task<bool> Seek(GlobalSystemMediaTransportControlsSession s, double seconds)
    {
        var tl = s.GetTimelineProperties();
        long ticks = tl.StartTime.Ticks + (long)(Math.Max(seconds, 0) * TimeSpan.TicksPerSecond);
        return s.TryChangePlaybackPositionAsync(ticks).AsTask();
    }

    // ---------- output ----------

    static void Emit(Action<Utf8JsonWriter> write)
    {
        using var ms = new MemoryStream();
        using (var w = new Utf8JsonWriter(ms))
        {
            w.WriteStartObject();
            write(w);
            w.WriteEndObject();
        }
        WriteLine(Encoding.UTF8.GetString(ms.ToArray()));
    }

    static void WriteLine(string json)
    {
        lock (OutLock)
        {
            Console.Out.Write(json);
            Console.Out.Write('\n');
            Console.Out.Flush();
        }
    }

    static void Log(Exception ex) => Console.Error.WriteLine(ex.ToString());
}
