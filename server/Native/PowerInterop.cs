using System.Diagnostics;
using System.Runtime.InteropServices;

namespace IpadPcServer.Native;

public static class PowerInterop
{
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool LockWorkStation();

    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    private static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

    private static readonly IntPtr HWND_BROADCAST = new(0xffff);
    private const uint WM_SYSCOMMAND = 0x0112;
    private static readonly IntPtr SC_MONITORPOWER = new(0xF170);
    private static readonly IntPtr MONITOR_POWER_OFF = new(2);

    [DllImport("powrprof.dll", SetLastError = true)]
    private static extern bool SetSuspendState(bool hibernate, bool forceCritical, bool disableWakeEvent);

    public static (bool ok, string message) Execute(string action)
    {
        switch (action.ToLowerInvariant())
        {
            case "display-off":
                _ = Task.Run(async () =>
                {
                    await Task.Delay(450);
                    PostMessage(HWND_BROADCAST, WM_SYSCOMMAND, SC_MONITORPOWER, MONITOR_POWER_OFF);
                });
                return (true, "モニターの画面を消灯します");

            case "lock":
                return LockWorkStation()
                    ? (true, "画面をロックしました")
                    : (false, "画面ロックに失敗しました");

            case "sleep":
                // Run slightly delayed so HTTP response reaches iPad before sleep
                _ = Task.Run(async () =>
                {
                    await Task.Delay(500);
                    SetSuspendState(false, false, false);
                });
                return (true, "スリープに移行します");

            case "restart":
                _ = Task.Run(async () =>
                {
                    await Task.Delay(600);
                    Process.Start(new ProcessStartInfo("shutdown", "/r /t 0")
                    {
                        CreateNoWindow = true,
                        UseShellExecute = false
                    });
                });
                return (true, "PCを再起動します");

            case "shutdown":
                _ = Task.Run(async () =>
                {
                    await Task.Delay(600);
                    Process.Start(new ProcessStartInfo("shutdown", "/s /t 0")
                    {
                        CreateNoWindow = true,
                        UseShellExecute = false
                    });
                });
                return (true, "PCをシャットダウンします");

            default:
                return (false, $"未対応の電源操作です: {action}");
        }
    }
}
