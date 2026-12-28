using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

// Захватывает звук, который воспроизводит конкретное окно Windows (его процесс
// и дочерние процессы), через WASAPI process loopback (Windows 10 2004+).
// Пишет в stdout сырой PCM: 48 кГц, 16 бит, stereo little-endian.
static class Program
{
    const string VirtualAudioDevice = @"VAD\Process_Loopback";

    static readonly Guid IID_IAudioClient = new Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2");
    static readonly Guid IID_IAudioCaptureClient = new Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317");
    static readonly Guid SubFormatPcm = new Guid("00000001-0000-0010-8000-00aa00389b71");

    const uint AUDCLNT_STREAMFLAGS_LOOPBACK = 0x00020000;
    const uint AUDCLNT_STREAMFLAGS_EVENTCALLBACK = 0x00040000;
    const uint AUDCLNT_BUFFERFLAGS_SILENT = 0x2;
    const ushort WAVE_FORMAT_EXTENSIBLE = 0xFFFE;
    const ushort VT_BLOB = 65;
    const int AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK = 1;
    const int PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE = 0;
    const int AUDCLNT_SHAREMODE_SHARED = 0;
    const uint WAIT_OBJECT_0 = 0;
    const uint WAIT_TIMEOUT = 0x102;
    const int COINIT_MULTITHREADED = 0x0;

    [StructLayout(LayoutKind.Sequential, Pack = 1)]
    struct WAVEFORMATEX
    {
        public ushort wFormatTag;
        public ushort nChannels;
        public uint nSamplesPerSec;
        public uint nAvgBytesPerSec;
        public ushort nBlockAlign;
        public ushort wBitsPerSample;
        public ushort cbSize;
    }

    [StructLayout(LayoutKind.Sequential, Pack = 1)]
    struct WAVEFORMATEXTENSIBLE
    {
        public WAVEFORMATEX Format;
        public ushort wValidBitsPerSample;
        public uint dwChannelMask;
        public Guid SubFormat;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS
    {
        public uint TargetProcessId;
        public int ProcessLoopbackMode;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct AUDIOCLIENT_ACTIVATION_PARAMS
    {
        public int ActivationType;
        public AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS ProcessLoopbackParams;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct BLOB
    {
        public uint cbSize;
        public IntPtr pBlobData;
    }

    [StructLayout(LayoutKind.Explicit)]
    struct PROPVARIANT
    {
        [FieldOffset(0)] public ushort vt;
        [FieldOffset(8)] public BLOB blob;
    }

    [ComImport, Guid("41D949AB-9862-444A-80F6-C261334DA5EB"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IActivateAudioInterfaceCompletionHandler
    {
        [PreserveSig]
        int ActivateCompleted(IActivateAudioInterfaceAsyncOperation activateOperation);
    }

    [ComImport, Guid("72A22D78-CDE4-431D-B8CC-843A71199B6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IActivateAudioInterfaceAsyncOperation
    {
        [PreserveSig]
        int GetActivateResult(out int activateResult, [MarshalAs(UnmanagedType.IUnknown)] out object activatedInterface);
    }

    [ComImport, Guid("94EA2B94-E9CC-49E0-C0FF-EE64CA8F5B90"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAgileObject
    {
    }

    [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
    class ActivationHandler : IActivateAudioInterfaceCompletionHandler, IAgileObject
    {
        public readonly ManualResetEventSlim Done = new ManualResetEventSlim(false);
        public int HResult = -1;
        public IAudioClient Client;

        public int ActivateCompleted(IActivateAudioInterfaceAsyncOperation op)
        {
            try
            {
                int activateHr;
                object activated;
                int opHr = op.GetActivateResult(out activateHr, out activated);
                if (opHr < 0)
                {
                    HResult = opHr;
                }
                else if (activateHr < 0)
                {
                    HResult = activateHr;
                }
                else
                {
                    Client = activated as IAudioClient;
                    HResult = Client != null ? 0 : unchecked((int)0x80004005);
                }
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("activation callback failed: " + ex.Message);
                HResult = ex.HResult != 0 ? ex.HResult : unchecked((int)0x80004005);
            }
            finally
            {
                Done.Set();
            }
            return 0;
        }
    }

    [ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioClient
    {
        [PreserveSig]
        int Initialize(int ShareMode, uint StreamFlags, long hnsBufferDuration, long hnsPeriodicity, ref WAVEFORMATEXTENSIBLE pFormat, IntPtr AudioSessionGuid);
        [PreserveSig]
        int GetBufferSize(out uint pNumBufferFrames);
        [PreserveSig]
        int GetStreamLatency(out long phnsLatency);
        [PreserveSig]
        int GetCurrentPadding(out uint pNumPaddingFrames);
        [PreserveSig]
        int IsFormatSupported(int ShareMode, ref WAVEFORMATEXTENSIBLE pFormat, out IntPtr ppClosestMatch);
        [PreserveSig]
        int GetMixFormat(out IntPtr ppDeviceFormat);
        [PreserveSig]
        int GetDevicePeriod(out long phnsDefaultDevicePeriod, out long phnsMinimumDevicePeriod);
        [PreserveSig]
        int Start();
        [PreserveSig]
        int Stop();
        [PreserveSig]
        int Reset();
        [PreserveSig]
        int SetEventHandle(IntPtr eventHandle);
        [PreserveSig]
        int GetService(ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object ppv);
    }

    [ComImport, Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioCaptureClient
    {
        [PreserveSig]
        int GetBuffer(out IntPtr ppData, out uint pNumFramesToRead, out uint pdwFlags, out ulong pu64DevicePosition, out ulong pu64QPCPosition);
        [PreserveSig]
        int ReleaseBuffer(uint NumFramesRead);
        [PreserveSig]
        int GetNextPacketSize(out uint pNumFramesInNextPacket);
    }

    [DllImport("Mmdevapi.dll", ExactSpelling = true, PreserveSig = true)]
    static extern int ActivateAudioInterfaceAsync(
        [MarshalAs(UnmanagedType.LPWStr)] string deviceInterfacePath,
        ref Guid riid,
        IntPtr activationParams,
        [MarshalAs(UnmanagedType.Interface)] IActivateAudioInterfaceCompletionHandler completionHandler,
        [MarshalAs(UnmanagedType.Interface)] out IActivateAudioInterfaceAsyncOperation activationOperation);

    [DllImport("ole32.dll")]
    static extern int CoInitializeEx(IntPtr pvReserved, int dwCoInit);

    [DllImport("user32.dll")]
    static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll")]
    static extern bool IsWindow(IntPtr hWnd);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr CreateEvent(IntPtr lpEventAttributes, bool bManualReset, bool bInitialState, string lpName);

    [DllImport("kernel32.dll")]
    static extern bool CloseHandle(IntPtr hObject);

    [DllImport("kernel32.dll")]
    static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);

    static void ThrowIfFailed(int hr, string operation)
    {
        if (hr < 0)
        {
            throw new COMException(operation + " failed (0x" + hr.ToString("X8") + ")", hr);
        }
    }

    static int Main(string[] args)
    {
        try
        {
            CoInitializeEx(IntPtr.Zero, COINIT_MULTITHREADED);

            long hwndValue = 0;
            for (int i = 0; i < args.Length - 1; i++)
            {
                if (args[i] == "--hwnd")
                {
                    long.TryParse(args[i + 1], out hwndValue);
                }
            }
            if (hwndValue == 0)
            {
                Console.Error.WriteLine("Не указан дескриптор окна (--hwnd)");
                return 2;
            }

            IntPtr hwnd = new IntPtr(hwndValue);
            if (!IsWindow(hwnd))
            {
                Console.Error.WriteLine("Окно уже закрыто");
                return 3;
            }

            uint pid;
            GetWindowThreadProcessId(hwnd, out pid);
            if (pid == 0)
            {
                Console.Error.WriteLine("Не удалось определить процесс окна");
                return 4;
            }

            var activationParams = new AUDIOCLIENT_ACTIVATION_PARAMS
            {
                ActivationType = AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK,
                ProcessLoopbackParams = new AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS
                {
                    TargetProcessId = pid,
                    ProcessLoopbackMode = PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE,
                },
            };
            int paramsSize = Marshal.SizeOf(typeof(AUDIOCLIENT_ACTIVATION_PARAMS));
            IntPtr paramsPtr = Marshal.AllocHGlobal(paramsSize);
            IntPtr pvPtr = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(PROPVARIANT)));
            var handler = new ActivationHandler();
            IActivateAudioInterfaceAsyncOperation operation = null;
            try
            {
                Marshal.StructureToPtr(activationParams, paramsPtr, false);
                var pv = new PROPVARIANT
                {
                    vt = VT_BLOB,
                    blob = new BLOB { cbSize = (uint)paramsSize, pBlobData = paramsPtr },
                };
                Marshal.StructureToPtr(pv, pvPtr, false);

                Guid iid = IID_IAudioClient;
                int hr = ActivateAudioInterfaceAsync(
                    VirtualAudioDevice, ref iid, pvPtr, handler, out operation);
                ThrowIfFailed(hr, "ActivateAudioInterfaceAsync");

                if (!handler.Done.Wait(10000))
                {
                    Console.Error.WriteLine("Превышено время ожидания запуска захвата звука");
                    return 5;
                }
                if (handler.HResult < 0 || handler.Client == null)
                {
                    ThrowIfFailed(handler.HResult, "GetActivateResult");
                }
            }
            finally
            {
                Marshal.FreeHGlobal(paramsPtr);
                Marshal.FreeHGlobal(pvPtr);
            }

            IAudioClient audioClient = handler.Client;

            var format = new WAVEFORMATEXTENSIBLE
            {
                Format = new WAVEFORMATEX
                {
                    wFormatTag = WAVE_FORMAT_EXTENSIBLE,
                    nChannels = 2,
                    nSamplesPerSec = 48000,
                    wBitsPerSample = 16,
                    nBlockAlign = 4,
                    nAvgBytesPerSec = 48000 * 4,
                    cbSize = 22,
                },
                wValidBitsPerSample = 16,
                dwChannelMask = 3,
                SubFormat = SubFormatPcm,
            };

            const long bufferDuration = 100 * 1000 * 10; // 100 мс в единицах 100 нс
            uint flags = AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_EVENTCALLBACK;
            int initHr = audioClient.Initialize(
                AUDCLNT_SHAREMODE_SHARED, flags, bufferDuration, 0, ref format, IntPtr.Zero);
            ThrowIfFailed(initHr, "IAudioClient.Initialize");

            IntPtr eventHandle = CreateEvent(IntPtr.Zero, false, false, null);
            if (eventHandle == IntPtr.Zero)
            {
                Console.Error.WriteLine("Не удалось создать событие захвата");
                return 6;
            }

            try
            {
                ThrowIfFailed(audioClient.SetEventHandle(eventHandle), "SetEventHandle");

                Guid captureIid = IID_IAudioCaptureClient;
                object service;
                ThrowIfFailed(audioClient.GetService(ref captureIid, out service), "GetService");
                var capture = service as IAudioCaptureClient;
                if (capture == null)
                {
                    Console.Error.WriteLine("Не удалось получить IAudioCaptureClient");
                    return 7;
                }

                ThrowIfFailed(audioClient.Start(), "IAudioClient.Start");

                Stream stdout = Console.OpenStandardOutput();
                byte[] buffer = new byte[65536];
                bool running = true;
                while (running)
                {
                    if (!IsWindow(hwnd))
                    {
                        break;
                    }

                    uint wait = WaitForSingleObject(eventHandle, 200);
                    if (wait == WAIT_TIMEOUT)
                    {
                        continue;
                    }
                    if (wait != WAIT_OBJECT_0)
                    {
                        break;
                    }

                    while (true)
                    {
                        uint packetFrames;
                        int nextHr = capture.GetNextPacketSize(out packetFrames);
                        if (nextHr < 0 || packetFrames == 0)
                        {
                            break;
                        }

                        IntPtr data;
                        uint frames;
                        uint pktFlags;
                        ulong devicePosition;
                        ulong qpcPosition;
                        int bufHr = capture.GetBuffer(out data, out frames, out pktFlags, out devicePosition, out qpcPosition);
                        if (bufHr < 0)
                        {
                            running = false;
                            break;
                        }

                        if (frames > 0)
                        {
                            int bytes = checked((int)frames * 4);
                            if (bytes > buffer.Length)
                            {
                                buffer = new byte[bytes];
                            }
                            bool silent = (pktFlags & AUDCLNT_BUFFERFLAGS_SILENT) != 0 || data == IntPtr.Zero;
                            if (silent)
                            {
                                Array.Clear(buffer, 0, bytes);
                            }
                            else
                            {
                                Marshal.Copy(data, buffer, 0, bytes);
                            }
                            stdout.Write(buffer, 0, bytes);
                        }
                        capture.ReleaseBuffer(frames);
                    }
                    stdout.Flush();
                }

                audioClient.Stop();
                return 0;
            }
            finally
            {
                CloseHandle(eventHandle);
            }
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine(ex.GetType().Name + ": " + ex.Message);
            return 1;
        }
    }
}
