using System.Runtime.InteropServices;

namespace IpadPcServer.Native;

public sealed record RawAudioSession(
    int ProcessId,
    string DisplayName,
    int State, // 0=Inactive, 1=Active, 2=Expired
    bool IsSystemSounds,
    int Volume,
    bool Muted
);

/// <summary>
/// Direct Windows Core Audio COM interop activating IAudioSessionManager2 directly
/// (avoids NAudio's v1 IAudioSessionManager activation returning null Sessions on .NET 10 / Win11).
/// </summary>
public static class NativeAudioSessions
{
    private static readonly Guid ClsidMMDeviceEnumerator = new("BCDE0395-E52F-467C-8E3D-C4579291692E");
    private static readonly Guid IidAudioSessionManager2 = new("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F");

    public static List<RawAudioSession> EnumerateSessions(string deviceId)
    {
        var results = new List<RawAudioSession>();
        IMMDeviceEnumerator? enumerator = null;
        IMMDevice? device = null;
        object? managerObj = null;
        IAudioSessionEnumerator? sessionEnum = null;

        try
        {
            enumerator = (IMMDeviceEnumerator)Activator.CreateInstance(Type.GetTypeFromCLSID(ClsidMMDeviceEnumerator)!)!;
            if (enumerator.GetDevice(deviceId, out device) != 0 || device is null)
                return results;

            Guid iid = IidAudioSessionManager2;
            if (device.Activate(ref iid, 23 /* CLSCTX_ALL */, IntPtr.Zero, out managerObj) != 0 || managerObj is null)
                return results;

            var manager2 = (IAudioSessionManager2)managerObj;
            if (manager2.GetSessionEnumerator(out sessionEnum) != 0 || sessionEnum is null)
                return results;

            if (sessionEnum.GetCount(out int count) != 0 || count <= 0)
                return results;

            for (int i = 0; i < count; i++)
            {
                IAudioSessionControl? ctl = null;
                try
                {
                    if (sessionEnum.GetSession(i, out ctl) != 0 || ctl is null)
                        continue;

                    ctl.GetState(out int state);
                    if (state == 2) continue; // Expired

                    ctl.GetDisplayName(out string? displayName);
                    int pid = 0;
                    bool isSystem = false;

                    if (ctl is IAudioSessionControl2 ctl2)
                    {
                        ctl2.GetProcessId(out uint upid);
                        pid = (int)upid;
                        isSystem = ctl2.IsSystemSoundsSession() == 0; // S_OK == 0
                    }

                    int vol = 100;
                    bool muted = false;
                    if (ctl is ISimpleAudioVolume simpleVol)
                    {
                        if (simpleVol.GetMasterVolume(out float scalar) == 0)
                            vol = scalar >= 0.995f ? 100 : Math.Clamp((int)Math.Round(scalar * 100.0, MidpointRounding.AwayFromZero), 0, 100);
                        if (simpleVol.GetMute(out bool m) == 0)
                            muted = m;
                    }

                    results.Add(new RawAudioSession(pid, displayName ?? string.Empty, state, isSystem, vol, muted));
                }
                catch { }
                finally
                {
                    if (ctl is not null) Marshal.ReleaseComObject(ctl);
                }
            }
        }
        catch { }
        finally
        {
            if (sessionEnum is not null) Marshal.ReleaseComObject(sessionEnum);
            if (managerObj is not null) Marshal.ReleaseComObject(managerObj);
            if (device is not null) Marshal.ReleaseComObject(device);
            if (enumerator is not null) Marshal.ReleaseComObject(enumerator);
        }

        return results;
    }

    public static bool MutateMatchingSessions(
        IEnumerable<string> deviceIds,
        Func<int, bool, string, bool> predicate,
        Action<ISimpleAudioVolume, int> action)
    {
        bool matched = false;
        IMMDeviceEnumerator? enumerator = null;

        try
        {
            enumerator = (IMMDeviceEnumerator)Activator.CreateInstance(Type.GetTypeFromCLSID(ClsidMMDeviceEnumerator)!)!;
            foreach (string deviceId in deviceIds)
            {
                IMMDevice? device = null;
                object? managerObj = null;
                IAudioSessionEnumerator? sessionEnum = null;
                try
                {
                    if (enumerator.GetDevice(deviceId, out device) != 0 || device is null) continue;
                    Guid iid = IidAudioSessionManager2;
                    if (device.Activate(ref iid, 23, IntPtr.Zero, out managerObj) != 0 || managerObj is null) continue;
                    var manager2 = (IAudioSessionManager2)managerObj;
                    if (manager2.GetSessionEnumerator(out sessionEnum) != 0 || sessionEnum is null) continue;
                    if (sessionEnum.GetCount(out int count) != 0) continue;

                    for (int i = 0; i < count; i++)
                    {
                        IAudioSessionControl? ctl = null;
                        try
                        {
                            if (sessionEnum.GetSession(i, out ctl) != 0 || ctl is null) continue;
                            ctl.GetState(out int state);
                            if (state == 2) continue;

                            int pid = 0;
                            bool isSystem = false;
                            if (ctl is IAudioSessionControl2 ctl2)
                            {
                                ctl2.GetProcessId(out uint upid);
                                pid = (int)upid;
                                isSystem = ctl2.IsSystemSoundsSession() == 0;
                            }

                            if (predicate(pid, isSystem, string.Empty) && ctl is ISimpleAudioVolume simpleVol)
                            {
                                action(simpleVol, pid);
                                matched = true;
                            }
                        }
                        catch { }
                        finally
                        {
                            if (ctl is not null) Marshal.ReleaseComObject(ctl);
                        }
                    }
                }
                catch { }
                finally
                {
                    if (sessionEnum is not null) Marshal.ReleaseComObject(sessionEnum);
                    if (managerObj is not null) Marshal.ReleaseComObject(managerObj);
                    if (device is not null) Marshal.ReleaseComObject(device);
                }
            }
        }
        catch { }
        finally
        {
            if (enumerator is not null) Marshal.ReleaseComObject(enumerator);
        }

        return matched;
    }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDeviceEnumerator
    {
        [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IntPtr ppDevices);
        [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppEndpoint);
        [PreserveSig] int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string pwstrId, out IMMDevice ppDevice);
        [PreserveSig] int RegisterEndpointNotificationCallback(IntPtr pClient);
        [PreserveSig] int UnregisterEndpointNotificationCallback(IntPtr pClient);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDevice
    {
        [PreserveSig] int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
        [PreserveSig] int OpenPropertyStore(int stgmAccess, out IntPtr ppProperties);
        [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string ppstrId);
        [PreserveSig] int GetState(out int pdwState);
    }

    [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionManager2
    {
        // IAudioSessionManager methods
        [PreserveSig] int GetAudioSessionControl(IntPtr audioSessionGuid, int streamFlags, out IntPtr sessionControl);
        [PreserveSig] int GetSimpleAudioVolume(IntPtr audioSessionGuid, int streamFlags, out IntPtr audioVolume);
        // IAudioSessionManager2 methods
        [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator sessionEnum);
        [PreserveSig] int RegisterSessionNotification(IntPtr sessionNotification);
        [PreserveSig] int UnregisterSessionNotification(IntPtr sessionNotification);
        [PreserveSig] int RegisterDuckNotification([MarshalAs(UnmanagedType.LPWStr)] string sessionID, IntPtr duckNotification);
        [PreserveSig] int UnregisterDuckNotification(IntPtr duckNotification);
    }

    [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionEnumerator
    {
        [PreserveSig] int GetCount(out int sessionCount);
        [PreserveSig] int GetSession(int sessionCount, out IAudioSessionControl session);
    }

    [ComImport, Guid("F4B1A599-7266-4319-A8CA-E70ACB11E8CD"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionControl
    {
        [PreserveSig] int GetState(out int pRetVal);
        [PreserveSig] int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        [PreserveSig] int SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string value, ref Guid eventContext);
        [PreserveSig] int GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        [PreserveSig] int SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string value, ref Guid eventContext);
        [PreserveSig] int GetGroupingParam(out Guid pRetVal);
        [PreserveSig] int SetGroupingParam(ref Guid overrideValue, ref Guid eventContext);
        [PreserveSig] int RegisterAudioSessionNotification(IntPtr newNotifications);
        [PreserveSig] int UnregisterAudioSessionNotification(IntPtr newNotifications);
    }

    [ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionControl2
    {
        // IAudioSessionControl base methods
        [PreserveSig] int GetState(out int pRetVal);
        [PreserveSig] int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        [PreserveSig] int SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string value, ref Guid eventContext);
        [PreserveSig] int GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        [PreserveSig] int SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string value, ref Guid eventContext);
        [PreserveSig] int GetGroupingParam(out Guid pRetVal);
        [PreserveSig] int SetGroupingParam(ref Guid overrideValue, ref Guid eventContext);
        [PreserveSig] int RegisterAudioSessionNotification(IntPtr newNotifications);
        [PreserveSig] int UnregisterAudioSessionNotification(IntPtr newNotifications);
        // IAudioSessionControl2 methods
        [PreserveSig] int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        [PreserveSig] int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        [PreserveSig] int GetProcessId(out uint pRetVal);
        [PreserveSig] int IsSystemSoundsSession();
        [PreserveSig] int SetDuckingPreference(bool optOut);
    }

    [ComImport, Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface ISimpleAudioVolume
    {
        [PreserveSig] int SetMasterVolume(float fLevel, ref Guid eventContext);
        [PreserveSig] int GetMasterVolume(out float pfLevel);
        [PreserveSig] int SetMute(bool bMute, ref Guid eventContext);
        [PreserveSig] int GetMute(out bool pbMute);
    }
}
