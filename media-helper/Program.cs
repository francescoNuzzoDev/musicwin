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
//
// Covers are read by a short-lived copy of this program (MusicWin.Media.exe --art <id>): on some
// PCs, once a process has opened a session's Thumbnail, Windows keeps handing that process the same
// media properties forever (the timeline still moves, title and cover stay on the old track).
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
    // After a track change the app may still hand out the previous cover, or none, for a moment:
    // the cover is read right away, again after 1 s and 3 s, then while it is still missing
    // every 2 s for a while and every 10 s after that (each read is a process: not every tick)
    static readonly int[] ArtTicks = [1, 3, 7];
    const int ArtRetryEvery = 4;
    const int ArtRetryFor = 40;
    const int ArtRetryLater = 20;
    const int ArtTimeoutMs = 8000;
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
        public bool ArtBusy;
    }

    static async Task<int> Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        Console.InputEncoding = new UTF8Encoding(false);
        if (args.Length == 2 && args[0] == "--art") return await ArtChild(args[1]);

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
        var current = manager.GetCurrentSession();
        string? currentId = null;
        var seen = new HashSet<string>();

        foreach (var (id, aumid, s) in WithIds(manager.GetSessions()))
        {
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

    // Two sessions of the same app (two browser tabs) get #2, #3...
    static IEnumerable<(string Id, string Aumid, GlobalSystemMediaTransportControlsSession Session)> WithIds(
        IReadOnlyList<GlobalSystemMediaTransportControlsSession> list)
    {
        var counts = new Dictionary<string, int>();
        foreach (var s in list)
        {
            string aumid = s.SourceAppUserModelId ?? "";
            counts[aumid] = counts.GetValueOrDefault(aumid) + 1;
            yield return (counts[aumid] == 1 ? aumid : $"{aumid}#{counts[aumid]}", aumid, s);
        }
    }

    static string TrackKeyOf(GlobalSystemMediaTransportControlsSessionMediaProperties p) =>
        $"{p.Title ?? ""}\u0001{p.Artist ?? ""}\u0001{p.AlbumTitle ?? ""}";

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

        string trackKey = TrackKeyOf(p);
        lock (t)
        {
            if (trackKey != t.TrackKey)
            {
                t.TrackKey = trackKey;
                t.ArtKey = "";
                t.ArtTries = 0;
            }
            t.ArtTries++;
            int n = t.ArtTries;
            bool missing = t.ArtKey == "";
            bool due = ArtTicks.Contains(n)
                || (missing && n % (n <= ArtRetryFor ? ArtRetryEvery : ArtRetryLater) == 0);
            if (!due || t.ArtBusy) return;
            t.ArtBusy = true;
        }
        // Never touch p.Thumbnail here: see the note at the top
        _ = FetchArt(t, trackKey);
    }

    // Reads the cover through a child process, without holding up the loop
    static async Task FetchArt(Tracked t, string trackKey)
    {
        try
        {
            var psi = new ProcessStartInfo(Environment.ProcessPath!)
            {
                RedirectStandardInput = true, // not the app's pipe
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                CreateNoWindow = true,
                StandardOutputEncoding = Encoding.UTF8,
            };
            psi.ArgumentList.Add("--art");
            psi.ArgumentList.Add(t.Id);
            using var proc = Process.Start(psi);
            if (proc == null) return;
            proc.StandardInput.Close();
            var errTask = proc.StandardError.ReadToEndAsync();
            string? line;
            try
            {
                line = await proc.StandardOutput.ReadLineAsync().WaitAsync(TimeSpan.FromMilliseconds(ArtTimeoutMs));
            }
            catch (TimeoutException)
            {
                Debug("cover read timed out");
                try { proc.Kill(); } catch { /* already gone */ }
                return;
            }
            string err = (await errTask).Trim();
            if (err != "") Debug(err);
            if (string.IsNullOrEmpty(line)) return; // no cover right now

            using var doc = JsonDocument.Parse(line);
            var root = doc.RootElement;
            // The track moved on while the cover was being read: that cover is not this track's
            if (root.GetProperty("track").GetString() != trackKey) return;
            byte[] bytes = Convert.FromBase64String(root.GetProperty("data").GetString() ?? "");
            if (bytes.Length == 0) return;
            string key = Convert.ToHexString(SHA1.HashData(bytes))[..16];
            lock (SentArt)
            {
                if (SentArt.Add(key))
                {
                    string mime = Mime(bytes);
                    Emit(w =>
                    {
                        w.WriteString("type", "art");
                        w.WriteString("key", key);
                        w.WriteString("mime", mime);
                        w.WriteBase64String("data", bytes);
                    });
                }
            }
            lock (t)
            {
                if (t.TrackKey == trackKey) t.ArtKey = key;
            }
            Wake.Set();
        }
        catch (Exception ex)
        {
            if (Environment.GetEnvironmentVariable("MUSICWIN_DEBUG") == "1") Log(ex);
        }
        finally
        {
            lock (t) t.ArtBusy = false;
        }
    }

    // MusicWin.Media.exe --art <id>: prints {"track":"<key>","data":"<base64>"} for that session's
    // current cover, or nothing when there is none, and exits
    static async Task<int> ArtChild(string id)
    {
        try
        {
            var mgr = await GlobalSystemMediaTransportControlsSessionManager.RequestAsync();
            var session = WithIds(mgr.GetSessions()).FirstOrDefault(x => x.Id == id).Session;
            if (session == null) return 0;
            var p = await Timed(session.TryGetMediaPropertiesAsync().AsTask());
            if (p?.Thumbnail == null) return 0;
            byte[]? bytes = await ReadThumbnail(p.Thumbnail);
            if (bytes == null) return 0;
            Emit(w =>
            {
                w.WriteString("track", TrackKeyOf(p));
                w.WriteBase64String("data", bytes);
            });
        }
        catch (Exception ex)
        {
            Log(ex);
        }
        return 0;
    }

    static async Task<byte[]?> ReadThumbnail(IRandomAccessStreamReference thumb)
    {
        using var stream = await Timed(thumb.OpenReadAsync().AsTask());
        if (stream == null) return null;
        ulong size = stream.Size;
        if (size == 0 || size > 8_000_000) return null;
        using var reader = new DataReader(stream.GetInputStreamAt(0));
        if (await Timed(reader.LoadAsync((uint)size).AsTask()) != (uint)size) return null;
        var bytes = new byte[size];
        reader.ReadBytes(bytes);
        return bytes;
    }

    static void Debug(string message)
    {
        if (Environment.GetEnvironmentVariable("MUSICWIN_DEBUG") == "1") Console.Error.WriteLine(message);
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
