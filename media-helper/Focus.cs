// Brings the player of a media session to the front: its window, and in a browser the tab
// that plays (found by its title through UI Automation, then selected).
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.Marshalling;
using System.Text;

namespace MusicWin.Media;

static partial class Focus
{
    // Used when the session's app id names no running program (Firefox uses a hash as its id)
    static readonly string[] Browsers = ["chrome", "msedge", "firefox", "brave", "opera", "vivaldi", "arc", "thorium", "librewolf", "zen", "waterfox", "floorp"];
    const int MaxNodes = 4000;

    public static void Run(string aumid, string title)
    {
        bool packaged = aumid.Contains('!');
        var pids = packaged ? new HashSet<int>() : ProcessIds(aumid);
        if (!packaged && pids.Count == 0) foreach (var b in Browsers) pids.UnionWith(Ids(b));

        string family = packaged ? aumid[..aumid.IndexOf('!')] : "";
        var windows = TopWindows(pid => packaged ? FamilyOf(pid) == family : pids.Contains(pid));

        if (windows.Count == 0)
        {
            // Nothing on screen: the app may be closed to the tray. Starting it again brings it back.
            Debug($"focus {aumid}: no window, starting it");
            Launch(packaged, aumid, pids);
            return;
        }

        string want = Normalize(title);
        nint target = 0;
        if (want != "")
        {
            target = SelectTab(windows, want);
            target = target != 0 ? target : windows.FirstOrDefault(w => Normalize(Text(w)).Contains(want));
        }
        target = target != 0 ? target : windows[0];
        Debug($"focus {aumid}: {windows.Count} window(s), \"{Text(target)}\"");
        Activate(target);
    }

    static void Debug(string line)
    {
        if (Environment.GetEnvironmentVariable("MUSICWIN_DEBUG") == "1") Console.Error.WriteLine(line);
    }

    // "chrome.exe" -> chrome · "Chrome" / "Chrome.ABCD" (a profile) -> chrome · "MSEdge" -> msedge
    static HashSet<int> ProcessIds(string aumid)
    {
        string name = aumid.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)
            ? Path.GetFileNameWithoutExtension(aumid)
            : aumid.Split('.')[0];
        return Ids(Path.GetFileName(name));
    }

    static HashSet<int> Ids(string processName)
    {
        var set = new HashSet<int>();
        foreach (var p in Process.GetProcessesByName(processName))
        {
            set.Add(p.Id);
            p.Dispose();
        }
        return set;
    }

    static void Launch(bool packaged, string aumid, HashSet<int> pids)
    {
        try
        {
            if (packaged)
            {
                Process.Start(new ProcessStartInfo("explorer.exe", $"shell:AppsFolder\\{aumid}") { UseShellExecute = false })?.Dispose();
                return;
            }
            foreach (int pid in pids)
            {
                using var p = Process.GetProcessById(pid);
                string? exe = p.MainModule?.FileName;
                if (exe == null || Browsers.Contains(Path.GetFileNameWithoutExtension(exe).ToLowerInvariant())) continue;
                Process.Start(new ProcessStartInfo(exe) { UseShellExecute = true })?.Dispose();
                return;
            }
        }
        catch
        {
            // not allowed or gone: nothing to bring back
        }
    }

    static void Activate(nint hwnd)
    {
        if (IsIconic(hwnd)) ShowWindow(hwnd, SW_RESTORE);
        if (SetForegroundWindow(hwnd)) return;
        // Windows lets only the app that got the last input take the foreground. The widget hands
        // that right over before asking (AllowSetForegroundWindow); if it did not arrive, a tap
        // of Alt counts as input of our own.
        keybd_event(VK_MENU, 0, 0, 0);
        keybd_event(VK_MENU, 0, KEYEVENTF_KEYUP, 0);
        SetForegroundWindow(hwnd);
    }

    // ---------- browser tabs ----------

    // Looks through the tab strips of the windows for a tab whose name holds the title
    // ("Song - YouTube", "(3) Song - YouTube - Audio playing"...), selects it and returns its window
    static nint SelectTab(List<nint> windows, string want)
    {
        IUIAutomation uia;
        try
        {
            uia = CreateAutomation();
        }
        catch
        {
            return 0;
        }
        for (int attempt = 0; attempt < 2; attempt++)
        {
            bool sawTabs = false;
            (IUIAutomationElement Tab, nint Window)? loose = null;
            foreach (var w in windows)
            {
                try
                {
                    var tab = FindTab(uia, w, want, ref sawTabs, out bool whole);
                    if (tab == null) continue;
                    if (whole) return Select(tab, w);
                    loose ??= (tab, w);
                }
                catch
                {
                    // a window that closed or does not answer: try the next one
                }
            }
            if (loose is var (t, lw)) return Select(t, lw);
            // A browser may build its accessibility tree only once it is asked for: ask again
            if (sawTabs) break;
            Thread.Sleep(300);
        }
        return 0;
    }

    static nint Select(IUIAutomationElement tab, nint window)
    {
        try
        {
            SelectElement(tab);
            Debug($"tab \"{tab.get_CurrentName()}\"");
        }
        catch
        {
            // the tab closed meanwhile: its window still comes forward
        }
        return window;
    }

    // The first tab whose name holds the title as a whole ("Song - YouTube"), else the first that holds
    // it at all ("Songs of the year"): whole is false for the second kind
    static IUIAutomationElement? FindTab(IUIAutomation uia, nint hwnd, string want, ref bool sawTabs, out bool whole)
    {
        whole = false;
        IUIAutomationElement? loose = null;
        var walker = uia.get_ControlViewWalker();
        var queue = new Queue<IUIAutomationElement>();
        queue.Enqueue(uia.ElementFromHandle(hwnd));
        int nodes = 0;
        while (queue.Count > 0 && nodes < MaxNodes)
        {
            var e = queue.Dequeue();
            nodes++;
            int type = e.get_CurrentControlType();
            if (type == UIA_TabItemControlTypeId)
            {
                sawTabs = true;
                string name = Normalize(e.get_CurrentName() ?? "");
                int at = name.IndexOf(want, StringComparison.Ordinal);
                if (at < 0) continue;
                int end = at + want.Length;
                if ((at == 0 || !char.IsLetterOrDigit(name[at - 1])) && (end == name.Length || !char.IsLetterOrDigit(name[end])))
                {
                    whole = true;
                    return e;
                }
                loose ??= e;
                continue;
            }
            if (type == UIA_DocumentControlTypeId) continue; // the web page itself: no tabs in there
            for (var c = walker.GetFirstChildElement(e); c != null; c = walker.GetNextSiblingElement(c)) queue.Enqueue(c);
        }
        return loose;
    }

    static void SelectElement(IUIAutomationElement e)
    {
        var cw = new StrategyBasedComWrappers();
        if (Pattern<IUIAutomationSelectionItemPattern>(cw, e, UIA_SelectionItemPatternId) is { } sel) { sel.Select(); return; }
        if (Pattern<IUIAutomationLegacyIAccessiblePattern>(cw, e, UIA_LegacyIAccessiblePatternId) is { } acc) { acc.DoDefaultAction(); return; }
        if (Pattern<IUIAutomationInvokePattern>(cw, e, UIA_InvokePatternId) is { } inv) inv.Invoke();
    }

    static T? Pattern<T>(StrategyBasedComWrappers cw, IUIAutomationElement e, int id) where T : class
    {
        Guid iid = typeof(T).GUID;
        nint p = e.GetCurrentPatternAs(id, in iid);
        if (p == 0) return null;
        try
        {
            return (T)cw.GetOrCreateObjectForComInstance(p, CreateObjectFlags.None);
        }
        finally
        {
            Marshal.Release(p);
        }
    }

    static IUIAutomation CreateAutomation()
    {
        Guid clsid = new("ff48dba4-60ef-4201-aa87-54103eef594e");
        Guid iid = typeof(IUIAutomation).GUID;
        int hr = CoCreateInstance(in clsid, 0, CLSCTX_INPROC_SERVER, in iid, out nint p);
        Marshal.ThrowExceptionForHR(hr);
        try
        {
            return (IUIAutomation)new StrategyBasedComWrappers().GetOrCreateObjectForComInstance(p, CreateObjectFlags.None);
        }
        finally
        {
            Marshal.Release(p);
        }
    }

    // Case and spacing apart: a tab name may differ from the media title in both
    static string Normalize(string s) => string.Join(' ', s.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries)).ToLowerInvariant();

    // ---------- windows ----------

    // The app's own windows on screen, topmost first
    static List<nint> TopWindows(Func<int, bool> belongs)
    {
        var list = new List<nint>();
        nint h = GetTopWindow(0);
        while (h != 0)
        {
            if (IsWindowVisible(h) && GetWindow(h, GW_OWNER) == 0 && (GetWindowLongPtrW(h, GWL_EXSTYLE) & WS_EX_TOOLWINDOW) == 0
                && GetWindowTextLengthW(h) > 0)
            {
                GetWindowThreadProcessId(h, out uint pid);
                if (belongs((int)pid)) list.Add(h);
            }
            h = GetWindow(h, GW_HWNDNEXT);
        }
        return list;
    }

    static unsafe string Text(nint hwnd)
    {
        int len = GetWindowTextLengthW(hwnd);
        if (len <= 0) return "";
        var buf = new char[len + 1];
        fixed (char* p = buf)
        {
            int n = GetWindowTextW(hwnd, p, buf.Length);
            return new string(p, 0, n);
        }
    }

    static readonly Dictionary<int, string> Families = new();

    static unsafe string FamilyOf(int pid)
    {
        if (Families.TryGetValue(pid, out var cached)) return cached;
        string family = "";
        nint h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, (uint)pid);
        if (h != 0)
        {
            uint len = 0;
            if (GetPackageFamilyName(h, ref len, null) == ERROR_INSUFFICIENT_BUFFER)
            {
                var buf = new char[len];
                fixed (char* p = buf)
                {
                    if (GetPackageFamilyName(h, ref len, p) == 0) family = new string(p, 0, (int)len - 1);
                }
            }
            CloseHandle(h);
        }
        Families[pid] = family;
        return family;
    }

    // ---------- native ----------

    const int SW_RESTORE = 9;
    const byte VK_MENU = 0x12;
    const uint KEYEVENTF_KEYUP = 2;
    const uint GW_HWNDNEXT = 2, GW_OWNER = 4;
    const int GWL_EXSTYLE = -20;
    const long WS_EX_TOOLWINDOW = 0x80;
    const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
    const int ERROR_INSUFFICIENT_BUFFER = 122;
    const uint CLSCTX_INPROC_SERVER = 1;
    const int UIA_TabItemControlTypeId = 50019, UIA_DocumentControlTypeId = 50030;
    const int UIA_InvokePatternId = 10000, UIA_SelectionItemPatternId = 10010, UIA_LegacyIAccessiblePatternId = 10018;

    [LibraryImport("user32.dll")] private static partial nint GetTopWindow(nint hwnd);
    [LibraryImport("user32.dll")] private static partial nint GetWindow(nint hwnd, uint cmd);
    [LibraryImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] private static partial bool IsWindowVisible(nint hwnd);
    [LibraryImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] private static partial bool IsIconic(nint hwnd);
    [LibraryImport("user32.dll")] private static partial nint GetWindowLongPtrW(nint hwnd, int index);
    [LibraryImport("user32.dll")] private static partial int GetWindowTextLengthW(nint hwnd);
    [LibraryImport("user32.dll")] private static unsafe partial int GetWindowTextW(nint hwnd, char* text, int max);
    [LibraryImport("user32.dll")] private static partial uint GetWindowThreadProcessId(nint hwnd, out uint pid);
    [LibraryImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] private static partial bool ShowWindow(nint hwnd, int cmd);
    [LibraryImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] private static partial bool SetForegroundWindow(nint hwnd);
    [LibraryImport("user32.dll")] private static partial void keybd_event(byte vk, byte scan, uint flags, nuint extra);
    [LibraryImport("kernel32.dll")] private static partial nint OpenProcess(uint access, [MarshalAs(UnmanagedType.Bool)] bool inherit, uint pid);
    [LibraryImport("kernel32.dll")] [return: MarshalAs(UnmanagedType.Bool)] private static partial bool CloseHandle(nint h);
    [LibraryImport("kernel32.dll")] private static unsafe partial int GetPackageFamilyName(nint process, ref uint length, char* name);
    [LibraryImport("ole32.dll")] private static partial int CoCreateInstance(in Guid clsid, nint outer, uint context, in Guid iid, out nint ppv);
}

// UI Automation, only the slots used here; the others keep their place in the vtable
[GeneratedComInterface, Guid("30cbe57d-d9d0-452a-ab13-7ac5ac4825ee")]
partial interface IUIAutomation
{
    void _CompareElements();
    void _CompareRuntimeIds();
    void _GetRootElement();
    IUIAutomationElement ElementFromHandle(nint hwnd);
    void _ElementFromPoint();
    void _GetFocusedElement();
    void _GetRootElementBuildCache();
    void _ElementFromHandleBuildCache();
    void _ElementFromPointBuildCache();
    void _GetFocusedElementBuildCache();
    void _CreateTreeWalker();
    IUIAutomationTreeWalker get_ControlViewWalker();
}

[GeneratedComInterface, Guid("4042c624-389c-4afc-a630-9df854a541fc")]
partial interface IUIAutomationTreeWalker
{
    void _GetParentElement();
    IUIAutomationElement? GetFirstChildElement(IUIAutomationElement element);
    void _GetLastChildElement();
    IUIAutomationElement? GetNextSiblingElement(IUIAutomationElement element);
}

[GeneratedComInterface, Guid("d22108aa-8ac5-49a5-837b-37bbb3d7591e")]
partial interface IUIAutomationElement
{
    void _SetFocus();
    void _GetRuntimeId();
    void _FindFirst();
    void _FindAll();
    void _FindFirstBuildCache();
    void _FindAllBuildCache();
    void _BuildUpdatedCache();
    void _GetCurrentPropertyValue();
    void _GetCurrentPropertyValueEx();
    void _GetCachedPropertyValue();
    void _GetCachedPropertyValueEx();
    nint GetCurrentPatternAs(int patternId, in Guid riid);
    void _GetCachedPatternAs();
    void _GetCurrentPattern();
    void _GetCachedPattern();
    void _GetCachedParent();
    void _GetCachedChildren();
    void _get_CurrentProcessId();
    int get_CurrentControlType();
    void _get_CurrentLocalizedControlType();
    [return: MarshalAs(UnmanagedType.BStr)] string? get_CurrentName();
}

[GeneratedComInterface, Guid("a8efa66a-0fda-421a-9194-38021f3578ea")]
partial interface IUIAutomationSelectionItemPattern
{
    void Select();
}

[GeneratedComInterface, Guid("828055ad-355b-4435-86d5-3b51c14a9b1b")]
partial interface IUIAutomationLegacyIAccessiblePattern
{
    void _Select();
    void DoDefaultAction();
}

[GeneratedComInterface, Guid("fb377fbe-8ea6-46d5-9c73-6499642d3059")]
partial interface IUIAutomationInvokePattern
{
    void Invoke();
}
