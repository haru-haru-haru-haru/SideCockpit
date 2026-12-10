using System.Runtime.InteropServices;

namespace IpadPcServer.Native;

/// <summary>
/// Wraps Windows undocumented WinRT/COM IAudioPolicyConfigFactory (Windows.Media.Internal.AudioPolicyConfig)
/// to query and change per-application audio output device routing on Windows 10/11.
/// Uses direct vtable invocation so it works cleanly on .NET 10 without InterfaceIsIInspectable limitations.
/// </summary>
public sealed unsafe class AudioPolicyConfigClient : IDisposable
{
    private const string ActivatableClassId = "Windows.Media.Internal.AudioPolicyConfig";
    private const string DevInterfaceAudioRender = "{e6327cad-dcec-4949-ae8a-991e976a79d2}";
    private const string SwdPrefix = @"\\?\SWD#MMDEVAPI#";

    // Known IIDs across Windows 10 (1803+) and Windows 11 (21H2/22H2/23H2/24H2/25H2)
    private static readonly Guid[] KnownFactoryIids =
    [
        new Guid("ab3d4648-e242-459f-b02f-541c70306324"), // Win11 21H2+
        new Guid("2a59116d-6c4f-45e0-a74f-707e3fef9258"), // Win10 1803..21H1
    ];

    // VTable slots:
    // 0..2: IUnknown (QI, AddRef, Release)
    // 3..5: IInspectable (GetIids, GetRuntimeClassName, GetTrustLevel)
    // 6..24: 19 internal methods
    // 25: SetPersistedDefaultAudioEndpoint(uint processId, int flow, int role, IntPtr deviceIdHString)
    // 26: GetPersistedDefaultAudioEndpoint(uint processId, int flow, int role, out IntPtr deviceIdHString)
    // 27: ClearAllPersistedApplicationDefaultEndpoints()
    private const int SlotSetPersisted = 25;
    private const int SlotGetPersisted = 26;

    private readonly object _lock = new();
    private IntPtr _factoryPtr;
    private bool _disposed;

    public bool IsSupported => _factoryPtr != IntPtr.Zero;

    public AudioPolicyConfigClient()
    {
        TryInitialize();
    }

    private void TryInitialize()
    {
        IntPtr hClass = IntPtr.Zero;
        try
        {
            if (WindowsCreateString(ActivatableClassId, (uint)ActivatableClassId.Length, out hClass) != 0)
                return;

            foreach (var iid in KnownFactoryIids)
            {
                var guid = iid;
                int hr = RoGetActivationFactory(hClass, ref guid, out IntPtr factory);
                if (hr == 0 && factory != IntPtr.Zero)
                {
                    _factoryPtr = factory;
                    return;
                }
            }
        }
        catch
        {
            _factoryPtr = IntPtr.Zero;
        }
        finally
        {
            if (hClass != IntPtr.Zero)
                WindowsDeleteString(hClass);
        }
    }

    public string? GetPersistedDefaultRenderDeviceId(uint processId)
    {
        if (!IsSupported || processId == 0) return null;

        lock (_lock)
        {
            if (_disposed || _factoryPtr == IntPtr.Zero) return null;

            IntPtr hResult = IntPtr.Zero;
            try
            {
                var vtable = *(IntPtr**)_factoryPtr;
                var fn = (delegate* unmanaged[Stdcall]<IntPtr, uint, int, int, out IntPtr, int>)vtable[SlotGetPersisted];
                // flow = 0 (eRender), role = 0 (eConsole)
                int hr = fn(_factoryPtr, processId, 0, 0, out hResult);
                if (hr != 0 || hResult == IntPtr.Zero)
                    return null;

                IntPtr rawPtr = WindowsGetStringRawBuffer(hResult, out uint length);
                if (rawPtr == IntPtr.Zero || length == 0)
                    return null;

                string raw = Marshal.PtrToStringUni(rawPtr, (int)length);
                return UnpackEndpointId(raw);
            }
            catch
            {
                return null;
            }
            finally
            {
                if (hResult != IntPtr.Zero)
                    WindowsDeleteString(hResult);
            }
        }
    }

    public bool SetPersistedDefaultRenderDevice(uint processId, string? mmDeviceId)
    {
        if (!IsSupported || processId == 0) return false;

        lock (_lock)
        {
            if (_disposed || _factoryPtr == IntPtr.Zero) return false;

            IntPtr hDevice = IntPtr.Zero;
            try
            {
                if (!string.IsNullOrWhiteSpace(mmDeviceId))
                {
                    string packed = PackRenderEndpointId(mmDeviceId);
                    if (WindowsCreateString(packed, (uint)packed.Length, out hDevice) != 0)
                        return false;
                }

                var vtable = *(IntPtr**)_factoryPtr;
                var fn = (delegate* unmanaged[Stdcall]<IntPtr, uint, int, int, IntPtr, int>)vtable[SlotSetPersisted];

                // Set for Console (0) and Multimedia (1) roles
                int hr1 = fn(_factoryPtr, processId, 0, 0, hDevice);
                int hr2 = fn(_factoryPtr, processId, 0, 1, hDevice);
                return hr1 == 0 || hr2 == 0;
            }
            catch
            {
                return false;
            }
            finally
            {
                if (hDevice != IntPtr.Zero)
                    WindowsDeleteString(hDevice);
            }
        }
    }

    public static string PackRenderEndpointId(string mmDeviceId)
        => $"{SwdPrefix}{mmDeviceId}#{DevInterfaceAudioRender}";

    public static string? UnpackEndpointId(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        int idx = raw.IndexOf(SwdPrefix, StringComparison.OrdinalIgnoreCase);
        if (idx < 0) return raw;
        string rest = raw[(idx + SwdPrefix.Length)..];
        int hashIdx = rest.IndexOf('#');
        return hashIdx > 0 ? rest[..hashIdx] : rest;
    }

    public void Dispose()
    {
        lock (_lock)
        {
            if (_disposed) return;
            _disposed = true;
            if (_factoryPtr != IntPtr.Zero)
            {
                Marshal.Release(_factoryPtr);
                _factoryPtr = IntPtr.Zero;
            }
        }
    }

    [DllImport("combase.dll", PreserveSig = true)]
    private static extern int RoGetActivationFactory(IntPtr activatableClassId, ref Guid iid, out IntPtr factory);

    [DllImport("combase.dll", CharSet = CharSet.Unicode, PreserveSig = true)]
    private static extern int WindowsCreateString(string sourceString, uint length, out IntPtr hstring);

    [DllImport("combase.dll", PreserveSig = true)]
    private static extern int WindowsDeleteString(IntPtr hstring);

    [DllImport("combase.dll", PreserveSig = true)]
    private static extern IntPtr WindowsGetStringRawBuffer(IntPtr hstring, out uint length);
}
