using System.Runtime.InteropServices;

namespace IpadPcServer.Native;

public sealed record AudioMetersDto(
    Dictionary<string, float> Devices,
    Dictionary<string, float> Sessions,
    float Mic
);

/// <summary>
/// Fast, low-allocation peak audio level reader using Windows Core Audio IAudioMeterInformation.
/// </summary>
public static class NativeAudioMeters
{
    private static readonly Guid ClsidMMDeviceEnumerator = new("BCDE0395-E52F-467C-8E3D-C4579291692E");
    private static readonly Guid IidAudioMeterInformation = new("C02216F6-8C67-4B5B-9D00-D008E73E0064");
    private static readonly Guid IidAudioSessionManager2 = new("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F");

    public static AudioMetersDto SampleMeters(
        IEnumerable<string> renderDeviceIds,
        string? defaultMicId,
        Func<int, bool, string?> resolveSessionKey)
    {
        var deviceLevels = new Dictionary<string, float>(StringComparer.OrdinalIgnoreCase);
        var sessionLevels = new Dictionary<string, float>(StringComparer.OrdinalIgnoreCase);
        float micLevel = 0f;

        IMMDeviceEnumerator? enumerator = null;
        try
        {
            enumerator = (IMMDeviceEnumerator)Activator.CreateInstance(Type.GetTypeFromCLSID(ClsidMMDeviceEnumerator)!)!;

            foreach (string deviceId in renderDeviceIds)
            {
                IMMDevice? dev = null;
                object? meterObj = null;
                object? mgrObj = null;
                IAudioSessionEnumerator? sessEnum = null;
                try
                {
                    if (enumerator.GetDevice(deviceId, out dev) != 0 || dev is null)
                        continue;

                    Guid meterIid = IidAudioMeterInformation;
                    if (dev.Activate(ref meterIid, 23, IntPtr.Zero, out meterObj) == 0 && meterObj is IAudioMeterInformation devMeter)
                    {
                        if (devMeter.GetPeakValue(out float peak) == 0)
                            deviceLevels[deviceId] = Math.Clamp(peak, 0f, 1f);
                    }

                    Guid mgrIid = IidAudioSessionManager2;
                    if (dev.Activate(ref mgrIid, 23, IntPtr.Zero, out mgrObj) == 0 && mgrObj is IAudioSessionManager2 mgr2)
                    {
                        if (mgr2.GetSessionEnumerator(out sessEnum) == 0 && sessEnum is not null && sessEnum.GetCount(out int count) == 0)
                        {
                            for (int i = 0; i < count; i++)
                            {
                                IAudioSessionControl? ctl = null;
                                try
                                {
                                    if (sessEnum.GetSession(i, out ctl) != 0 || ctl is null) continue;
                                    ctl.GetState(out int state);
                                    if (state != 1) continue; // Only Active sessions emit audio

                                    int pid = 0;
                                    bool isSystem = false;
                                    if (ctl is IAudioSessionControl2 ctl2)
                                    {
                                        ctl2.GetProcessId(out uint upid);
                                        pid = (int)upid;
                                        isSystem = ctl2.IsSystemSoundsSession() == 0;
                                    }

                                    string? key = resolveSessionKey(pid, isSystem);
                                    if (string.IsNullOrEmpty(key)) continue;

                                    if (ctl is IAudioMeterInformation sessMeter && sessMeter.GetPeakValue(out float peak) == 0)
                                    {
                                        float clamped = Math.Clamp(peak, 0f, 1f);
                                        if (!sessionLevels.TryGetValue(key, out float prev) || clamped > prev)
                                            sessionLevels[key] = clamped;
                                    }
                                }
                                catch { }
                                finally
                                {
                                    if (ctl is not null) Marshal.ReleaseComObject(ctl);
                                }
                            }
                        }
                    }
                }
                catch { }
                finally
                {
                    if (sessEnum is not null) Marshal.ReleaseComObject(sessEnum);
                    if (mgrObj is not null) Marshal.ReleaseComObject(mgrObj);
                    if (meterObj is not null) Marshal.ReleaseComObject(meterObj);
                    if (dev is not null) Marshal.ReleaseComObject(dev);
                }
            }

            if (!string.IsNullOrWhiteSpace(defaultMicId))
            {
                IMMDevice? micDev = null;
                object? micMeterObj = null;
                try
                {
                    if (enumerator.GetDevice(defaultMicId, out micDev) == 0 && micDev is not null)
                    {
                        Guid meterIid = IidAudioMeterInformation;
                        if (micDev.Activate(ref meterIid, 23, IntPtr.Zero, out micMeterObj) == 0 &&
                            micMeterObj is IAudioMeterInformation micMeter &&
                            micMeter.GetPeakValue(out float peak) == 0)
                        {
                            micLevel = Math.Clamp(peak, 0f, 1f);
                        }
                    }
                }
                catch { }
                finally
                {
                    if (micMeterObj is not null) Marshal.ReleaseComObject(micMeterObj);
                    if (micDev is not null) Marshal.ReleaseComObject(micDev);
                }
            }
        }
        catch { }
        finally
        {
            if (enumerator is not null) Marshal.ReleaseComObject(enumerator);
        }

        return new AudioMetersDto(deviceLevels, sessionLevels, micLevel);
    }

    [ComImport, Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioMeterInformation
    {
        [PreserveSig] int GetPeakValue(out float pfPeak);
        [PreserveSig] int GetMeteringChannelCount(out int pnChannelCount);
        [PreserveSig] int GetChannelsPeakValues(int u32ChannelCount, IntPtr afPeakValues);
        [PreserveSig] int QueryHardwareSupport(out int pdwHardwareSupportMask);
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
        [PreserveSig] int GetAudioSessionControl(IntPtr audioSessionGuid, int streamFlags, out IntPtr sessionControl);
        [PreserveSig] int GetSimpleAudioVolume(IntPtr audioSessionGuid, int streamFlags, out IntPtr audioVolume);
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
        [PreserveSig] int GetState(out int pRetVal);
        [PreserveSig] int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        [PreserveSig] int SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string value, ref Guid eventContext);
        [PreserveSig] int GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        [PreserveSig] int SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string value, ref Guid eventContext);
        [PreserveSig] int GetGroupingParam(out Guid pRetVal);
        [PreserveSig] int SetGroupingParam(ref Guid overrideValue, ref Guid eventContext);
        [PreserveSig] int RegisterAudioSessionNotification(IntPtr newNotifications);
        [PreserveSig] int UnregisterAudioSessionNotification(IntPtr newNotifications);
        [PreserveSig] int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        [PreserveSig] int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        [PreserveSig] int GetProcessId(out uint pRetVal);
        [PreserveSig] int IsSystemSoundsSession();
        [PreserveSig] int SetDuckingPreference(bool optOut);
    }
}
