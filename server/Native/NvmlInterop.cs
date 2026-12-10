using System.Runtime.InteropServices;
using System.Text;

namespace IpadPcServer.Native;

/// <summary>
/// Zero-overhead native NVIDIA NVML (nvml.dll) reader for GPU load, temperature, and name.
/// Avoids loading LibreHardwareMonitor's GPU/NVAPI/HidSharp stack (~15-20MB RAM saved).
/// </summary>
public sealed class NvmlGpuMonitor : IDisposable
{
    private IntPtr _device;
    private string _name = "NVIDIA GPU";
    private bool _initialized;

    public bool IsAvailable => _initialized && _device != IntPtr.Zero;
    public string DeviceName => _name;

    public NvmlGpuMonitor()
    {
        try
        {
            if (nvmlInit_v2() != 0)
                return;

            _initialized = true;
            if (nvmlDeviceGetHandleByIndex_v2(0, out _device) != 0 || _device == IntPtr.Zero)
            {
                nvmlShutdown();
                _initialized = false;
                return;
            }

            var buf = new byte[96];
            if (nvmlDeviceGetName(_device, buf, (uint)buf.Length) == 0)
            {
                int nul = Array.IndexOf(buf, (byte)0);
                string parsed = Encoding.UTF8.GetString(buf, 0, nul >= 0 ? nul : buf.Length).Trim();
                if (!string.IsNullOrEmpty(parsed))
                    _name = parsed;
            }
        }
        catch
        {
            _initialized = false;
            _device = IntPtr.Zero;
        }
    }

    public bool TrySample(out double gpuLoadPercent, out double? gpuTempC)
    {
        gpuLoadPercent = 0;
        gpuTempC = null;
        if (!IsAvailable) return false;

        try
        {
            bool anyOk = false;
            if (nvmlDeviceGetUtilizationRates(_device, out var util) == 0)
            {
                gpuLoadPercent = Math.Clamp(util.Gpu, 0, 100);
                anyOk = true;
            }

            if (nvmlDeviceGetTemperature(_device, 0 /* NVML_TEMPERATURE_GPU */, out uint temp) == 0 && temp > 0 && temp < 130)
            {
                gpuTempC = temp;
                anyOk = true;
            }

            return anyOk;
        }
        catch
        {
            return false;
        }
    }

    public void Dispose()
    {
        if (_initialized)
        {
            _initialized = false;
            _device = IntPtr.Zero;
            try { nvmlShutdown(); } catch { }
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct NvmlUtilization
    {
        public uint Gpu;
        public uint Memory;
    }

    [DllImport("nvml.dll", CallingConvention = CallingConvention.Cdecl)]
    private static extern int nvmlInit_v2();

    [DllImport("nvml.dll", CallingConvention = CallingConvention.Cdecl)]
    private static extern int nvmlShutdown();

    [DllImport("nvml.dll", CallingConvention = CallingConvention.Cdecl)]
    private static extern int nvmlDeviceGetHandleByIndex_v2(uint index, out IntPtr device);

    [DllImport("nvml.dll", CallingConvention = CallingConvention.Cdecl)]
    private static extern int nvmlDeviceGetName(IntPtr device, byte[] name, uint length);

    [DllImport("nvml.dll", CallingConvention = CallingConvention.Cdecl)]
    private static extern int nvmlDeviceGetUtilizationRates(IntPtr device, out NvmlUtilization utilization);

    [DllImport("nvml.dll", CallingConvention = CallingConvention.Cdecl)]
    private static extern int nvmlDeviceGetTemperature(IntPtr device, int sensorType, out uint temp);
}
