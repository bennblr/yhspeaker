using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

// Список свёрнутых окон и их разворачивание без перехвата фокуса.
// Нужен потому, что Chromium не показывает свёрнутые окна в desktopCapturer.
static class Program
{
    delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll")]
    static extern bool IsWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int GetWindowTextLength(IntPtr hWnd);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll")]
    static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll")]
    static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")]
    static extern IntPtr GetWindowLongPtr(IntPtr hWnd, int nIndex);

    [DllImport("dwmapi.dll")]
    static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);

    const int GWL_EXSTYLE = -20;
    const long WS_EX_TOOLWINDOW = 0x00000080;
    const int DWMWA_CLOAKED = 14;
    const int SW_SHOWNOACTIVATE = 4;

    static uint excludedPid;

    static bool IsCloaked(IntPtr hwnd)
    {
        try
        {
            int cloaked;
            if (DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, out cloaked, sizeof(int)) == 0)
            {
                return cloaked != 0;
            }
        }
        catch
        {
            // На старых системах атрибута может не быть.
        }
        return false;
    }

    static bool ListWindow(IntPtr hwnd, IntPtr lParam)
    {
        if (!IsWindowVisible(hwnd) || !IsIconic(hwnd)) return true;
        if (IsCloaked(hwnd)) return true;

        long exStyle = GetWindowLongPtr(hwnd, GWL_EXSTYLE).ToInt64();
        if ((exStyle & WS_EX_TOOLWINDOW) != 0) return true;

        int length = GetWindowTextLength(hwnd);
        if (length <= 0) return true;
        var title = new StringBuilder(length + 1);
        GetWindowText(hwnd, title, title.Capacity);
        string text = title.ToString().Trim();
        if (text.Length == 0) return true;

        uint pid;
        GetWindowThreadProcessId(hwnd, out pid);
        if (excludedPid != 0 && pid == excludedPid) return true;

        string encoded = Convert.ToBase64String(Encoding.UTF8.GetBytes(text));
        Console.WriteLine(hwnd.ToInt64().ToString() + "\t" + encoded);
        return true;
    }

    static int RestoreWindow(long hwndValue)
    {
        IntPtr hwnd = new IntPtr(hwndValue);
        if (!IsWindow(hwnd)) return 2;
        if (!IsIconic(hwnd) && IsWindowVisible(hwnd)) return 0;

        ShowWindowAsync(hwnd, SW_SHOWNOACTIVATE);
        for (int i = 0; i < 25; i++)
        {
            if (!IsIconic(hwnd) && IsWindowVisible(hwnd)) return 0;
            Thread.Sleep(30);
        }
        return 1;
    }

    static int Main(string[] args)
    {
        if (args.Length == 0) return 2;
        if (args[0] == "--list")
        {
            for (int i = 1; i < args.Length - 1; i++)
            {
                if (args[i] == "--exclude-pid")
                {
                    uint.TryParse(args[i + 1], out excludedPid);
                }
            }
            EnumWindows(ListWindow, IntPtr.Zero);
            return 0;
        }
        if (args[0] == "--restore" && args.Length > 1)
        {
            long hwndValue;
            if (!long.TryParse(args[1], out hwndValue) || hwndValue == 0) return 2;
            return RestoreWindow(hwndValue);
        }
        return 2;
    }
}
