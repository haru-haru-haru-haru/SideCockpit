using System.Runtime.InteropServices;

namespace IpadPcServer.Native;

/// <summary>
/// Sends global Windows keyboard shortcuts via Win32 SendInput (works even inside fullscreen games
/// without stealing window focus — ideal for Discord Mute / Deafen global keybinds).
/// </summary>
public static class InputSender
{
    private const uint InputKeyboard = 1;
    private const uint KeyEventFKeyUp = 0x0002;
    private const uint KeyEventFExtendedKey = 0x0001;

    private static readonly Dictionary<string, ushort> NamedKeys = new(StringComparer.OrdinalIgnoreCase)
    {
        ["CTRL"] = 0x11, ["CONTROL"] = 0x11,
        ["SHIFT"] = 0x10,
        ["ALT"] = 0x12,
        ["WIN"] = 0x5B, ["META"] = 0x5B,
        ["SPACE"] = 0x20, ["ENTER"] = 0x0D, ["TAB"] = 0x09, ["ESC"] = 0x1B, ["ESCAPE"] = 0x1B,
        ["BACKSPACE"] = 0x08, ["DELETE"] = 0x2E, ["INSERT"] = 0x2D,
        ["HOME"] = 0x24, ["END"] = 0x23, ["PAGEUP"] = 0x21, ["PAGEDOWN"] = 0x22,
        ["UP"] = 0x26, ["DOWN"] = 0x28, ["LEFT"] = 0x25, ["RIGHT"] = 0x27,
        ["PAUSE"] = 0x13, ["SCROLLLOCK"] = 0x91,
        ["NUM0"] = 0x60, ["NUM1"] = 0x61, ["NUM2"] = 0x62, ["NUM3"] = 0x63, ["NUM4"] = 0x64,
        ["NUM5"] = 0x65, ["NUM6"] = 0x66, ["NUM7"] = 0x67, ["NUM8"] = 0x68, ["NUM9"] = 0x69,
        ["NUMPAD0"] = 0x60, ["NUMPAD1"] = 0x61, ["NUMPAD2"] = 0x62, ["NUMPAD3"] = 0x63, ["NUMPAD4"] = 0x64,
        ["NUMPAD5"] = 0x65, ["NUMPAD6"] = 0x66, ["NUMPAD7"] = 0x67, ["NUMPAD8"] = 0x68, ["NUMPAD9"] = 0x69,
        ["MULTIPLY"] = 0x6A, ["ADD"] = 0x6B, ["SUBTRACT"] = 0x6D, ["DECIMAL"] = 0x6E, ["DIVIDE"] = 0x6F,
        ["F1"] = 0x70, ["F2"] = 0x71, ["F3"] = 0x72, ["F4"] = 0x73, ["F5"] = 0x74, ["F6"] = 0x75,
        ["F7"] = 0x76, ["F8"] = 0x77, ["F9"] = 0x78, ["F10"] = 0x79, ["F11"] = 0x7A, ["F12"] = 0x7B,
        ["F13"] = 0x7C, ["F14"] = 0x7D, ["F15"] = 0x7E, ["F16"] = 0x7F, ["F17"] = 0x80, ["F18"] = 0x81,
        ["F19"] = 0x82, ["F20"] = 0x83, ["F21"] = 0x84, ["F22"] = 0x85, ["F23"] = 0x86, ["F24"] = 0x87,
        ["MINUS"] = 0xBD, ["-"] = 0xBD, ["PLUS"] = 0xBB, ["="] = 0xBB,
        ["["] = 0xDB, ["]"] = 0xDD, [";"] = 0xBA, ["'"] = 0xDE, [","] = 0xBC, ["."] = 0xBE, ["/"] = 0xBF
    };

    public static List<ushort> ParseShortcut(string combo)
    {
        var keys = new List<ushort>();
        if (string.IsNullOrWhiteSpace(combo)) return keys;

        foreach (string rawPart in combo.Split('+', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            if (NamedKeys.TryGetValue(rawPart, out ushort vk))
            {
                keys.Add(vk);
            }
            else if (rawPart.Length == 1)
            {
                char ch = char.ToUpperInvariant(rawPart[0]);
                if (ch is (>= 'A' and <= 'Z') or (>= '0' and <= '9'))
                    keys.Add(ch);
            }
        }
        return keys;
    }

    public static (bool ok, string message) SendShortcut(string combo)
    {
        var keys = ParseShortcut(combo);
        if (keys.Count == 0)
            return (false, $"無効なショートカット形式です: {combo}");

        // Send key-down, hold briefly so polling-based keybind listeners (like Discord's discord_utils)
        // reliably observe the key state, then send key-up in reverse order.
        var downInputs = new INPUT[keys.Count];
        for (int i = 0; i < keys.Count; i++)
            downInputs[i] = BuildKeyInput(keys[i], keyUp: false);

        var upInputs = new INPUT[keys.Count];
        for (int i = 0; i < keys.Count; i++)
            upInputs[i] = BuildKeyInput(keys[keys.Count - 1 - i], keyUp: true);

        int cbSize = Marshal.SizeOf<INPUT>();
        uint sentDown = SendInput((uint)downInputs.Length, downInputs, cbSize);
        Thread.Sleep(45);
        uint sentUp = SendInput((uint)upInputs.Length, upInputs, cbSize);

        uint total = sentDown + sentUp;
        int expected = downInputs.Length + upInputs.Length;
        return total == expected
            ? (true, $"ショートカット ({combo}) を送信しました")
            : (false, $"キー送信に失敗しました (sent={total}/{expected})");
    }

    private static INPUT BuildKeyInput(ushort vk, bool keyUp)
    {
        uint flags = keyUp ? KeyEventFKeyUp : 0;
        if (vk is 0x5B or 0x21 or 0x22 or 0x23 or 0x24 or 0x25 or 0x26 or 0x27 or 0x28 or 0x2D or 0x2E)
            flags |= KeyEventFExtendedKey;

        ushort scan = (ushort)MapVirtualKeyW(vk, 0);
        return new INPUT
        {
            type = InputKeyboard,
            u = new InputUnion
            {
                ki = new KEYBDINPUT
                {
                    wVk = vk,
                    wScan = scan,
                    dwFlags = flags,
                    time = 0,
                    dwExtraInfo = IntPtr.Zero
                }
            }
        };
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

    [DllImport("user32.dll")]
    private static extern uint MapVirtualKeyW(uint uCode, uint uMapType);

    [StructLayout(LayoutKind.Sequential)]
    private struct INPUT
    {
        public uint type;
        public InputUnion u;
    }

    [StructLayout(LayoutKind.Explicit)]
    private struct InputUnion
    {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
        [FieldOffset(0)] public HARDWAREINPUT hi;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MOUSEINPUT
    {
        public int dx, dy;
        public uint mouseData, dwFlags, time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct KEYBDINPUT
    {
        public ushort wVk, wScan;
        public uint dwFlags, time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct HARDWAREINPUT
    {
        public uint uMsg;
        public ushort wParamL, wParamH;
    }
}
