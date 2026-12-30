using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;

internal static class WhisperSandbox
{
    private const string Identity = "KoalaChat.Whisper.Worker";
    private const uint ExtendedStartupInfo = 0x00080000;
    private const uint NoWindow = 0x08000000;
    private const uint BelowNormalPriorityClass = 0x00004000;
    private const uint UseStandardHandles = 0x100;
    private const uint KillOnJobClose = 0x2000;
    private const int JobExtendedLimits = 9;
    private const int JobCpuRateControl = 15;
    private const uint CpuRateEnable = 0x1;
    private const uint CpuRateHardCap = 0x4;
    private const int HandleList = 0x00020002;
    private const int SecurityCapabilities = 0x00020009;
    private const int JobList = 0x0002000d;

    [StructLayout(LayoutKind.Sequential)]
    private struct Capabilities
    {
        public IntPtr Sid, Entries;
        public uint Count, Reserved;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Startup
    {
        public uint Size;
        public IntPtr Reserved, Desktop, Title;
        public uint X, Y, XSize, YSize, ColumnCount, RowCount, Fill, Flags;
        public ushort Show, ReservedSize;
        public IntPtr ReservedBytes, Input, Output, Error;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct StartupEx
    {
        public Startup Basic;
        public IntPtr Attributes;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ProcessInfo
    {
        public IntPtr Process, Thread;
        public uint ProcessId, ThreadId;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct BasicLimits
    {
        public long ProcessTime, JobTime;
        public uint Flags;
        public UIntPtr MinWorkingSet, MaxWorkingSet;
        public uint ActiveProcesses;
        public UIntPtr Affinity;
        public uint Priority, Scheduling;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct JobLimits
    {
        public BasicLimits Basic;
        public ulong ReadOps, WriteOps, OtherOps, ReadBytes, WriteBytes, OtherBytes;
        public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct CpuRateLimits
    {
        public uint ControlFlags;
        public uint CpuRate;
    }

    [DllImport("userenv.dll", CharSet = CharSet.Unicode)]
    private static extern int CreateAppContainerProfile(string name, string title, string description,
        IntPtr capabilities, uint count, out IntPtr sid);
    [DllImport("userenv.dll", CharSet = CharSet.Unicode)]
    private static extern int DeriveAppContainerSidFromAppContainerName(string name, out IntPtr sid);
    [DllImport("advapi32.dll")]
    private static extern IntPtr FreeSid(IntPtr sid);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr attribute,
        IntPtr value, IntPtr size, IntPtr previous, IntPtr returned);
    [DllImport("kernel32.dll")]
    private static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool CreateProcess(string application, StringBuilder command, IntPtr processAttributes,
        IntPtr threadAttributes, bool inherit, uint flags, IntPtr environment, string directory,
        ref StartupEx startup, out ProcessInfo process);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr CreateJobObject(IntPtr attributes, IntPtr name);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(IntPtr job, int kind, ref JobLimits limits, uint size);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(IntPtr job, int kind, ref CpuRateLimits limits, uint size);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr GetStdHandle(int id);
    [DllImport("kernel32.dll")]
    private static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool DuplicateHandle(IntPtr sourceProcess, IntPtr source, IntPtr targetProcess,
        out IntPtr target, uint access, bool inherit, uint options);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint WaitForSingleObject(IntPtr handle, uint timeout);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetExitCodeProcess(IntPtr process, out uint exitCode);

    private static void Check(bool success, string operation)
    {
        if (!success)
        {
            int code = Marshal.GetLastWin32Error();
            throw new Win32Exception(code, operation + " failed with Win32 error " + code);
        }
    }

    private static IntPtr DuplicateStandardHandle(int id)
    {
        IntPtr handle;
        IntPtr self = GetCurrentProcess();
        Check(DuplicateHandle(self, GetStdHandle(id), self, out handle, 0, true, 2), "Duplicate standard handle");
        return handle;
    }

    private static void AddAttribute(IntPtr list, int id, IntPtr value, int size)
    {
        Check(UpdateProcThreadAttribute(list, 0, new IntPtr(id), value, new IntPtr(size),
            IntPtr.Zero, IntPtr.Zero), "Configure AppContainer launch");
    }

    private static int Main(string[] args)
    {
        try
        {
            if ((args.Length != 2 && args.Length != 3 && args.Length != 5 && args.Length != 6) ||
                (args[1] != "auto" && args[1] != "de" && args[1] != "en") ||
                (args.Length >= 3 && args[2] != "timestamps" && args[2] != "text") ||
                (args.Length >= 5 && args[4] != "vad" && args[4] != "no-vad"))
                throw new ArgumentException("Expected a Whisper package directory and language");
            string directory = Path.GetFullPath(args[0]);
            if ((File.GetAttributes(directory) & FileAttributes.ReparsePoint) != 0)
                throw new IOException("Whisper package cannot be a reparse point");
            string executable = Path.Combine(directory, "whisper-cli.exe");
            string modelName;
            switch (args.Length >= 5 ? args[3] : "base")
            {
                case "base": modelName = "ggml-base-q5_1.bin"; break;
                case "small": modelName = "ggml-small-q5_1.bin"; break;
                case "turbo": modelName = "ggml-large-v3-turbo-q5_0.bin"; break;
                default: throw new ArgumentException("Unknown Whisper model");
            }
            string model = Path.Combine(directory, modelName);
            bool vad = args.Length >= 5 && args[4] == "vad";
            string prompt = args.Length == 6 ? SanitizePrompt(args[5]) : "";
            IntPtr sid;
            int result = CreateAppContainerProfile(Identity, "KoalaChat Whisper", "Local speech transcription",
                IntPtr.Zero, 0, out sid);
            if (result == unchecked((int)0x800700b7)) result = DeriveAppContainerSidFromAppContainerName(Identity, out sid);
            Marshal.ThrowExceptionForHR(result);
            try
            {
                var accountSid = new SecurityIdentifier(sid);
                EnsureDirectoryAccess(directory, accountSid);
                EnsurePackageFileAccess(directory, accountSid);
                return Run(executable, model, directory, args[1], args.Length >= 3 && args[2] == "timestamps", vad, prompt, sid);
            }
            finally { FreeSid(sid); }
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error);
            return 1;
        }
    }

    private static bool HasReadAndExecute(AuthorizationRuleCollection rules, SecurityIdentifier accountSid, InheritanceFlags inheritance)
    {
        foreach (FileSystemAccessRule rule in rules)
        {
            if (rule.IdentityReference.Equals(accountSid) &&
                rule.AccessControlType == AccessControlType.Allow &&
                (rule.FileSystemRights & FileSystemRights.ReadAndExecute) == FileSystemRights.ReadAndExecute &&
                (rule.InheritanceFlags & inheritance) == inheritance)
                return true;
        }
        return false;
    }

    private static void EnsureDirectoryAccess(string directory, SecurityIdentifier accountSid)
    {
        const InheritanceFlags inheritance = InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit;
        var permissions = Directory.GetAccessControl(directory, AccessControlSections.Access);
        if (HasReadAndExecute(permissions.GetAccessRules(true, false, typeof(SecurityIdentifier)), accountSid, inheritance))
            return;
        permissions.SetAccessRule(new FileSystemAccessRule(accountSid,
            FileSystemRights.ReadAndExecute, inheritance, PropagationFlags.None, AccessControlType.Allow));
        Directory.SetAccessControl(directory, permissions);
    }

    private static void EnsurePackageFileAccess(string directory, SecurityIdentifier accountSid)
    {
        // Models downloaded by installQuality() are renamed from a sibling staging folder; on NTFS a same-volume
        // rename keeps the staging ACL instead of inheriting the package folder's AppContainer ACE.
        foreach (string file in Directory.GetFiles(directory))
        {
            if ((File.GetAttributes(file) & FileAttributes.ReparsePoint) != 0)
                throw new IOException("Whisper package file cannot be a reparse point");
            var permissions = File.GetAccessControl(file, AccessControlSections.Access);
            if (HasReadAndExecute(permissions.GetAccessRules(true, true, typeof(SecurityIdentifier)), accountSid, InheritanceFlags.None))
                continue;
            permissions.SetAccessRule(new FileSystemAccessRule(accountSid,
                FileSystemRights.ReadAndExecute, AccessControlType.Allow));
            File.SetAccessControl(file, permissions);
        }
    }

    private static string SanitizePrompt(string raw)
    {
        if (string.IsNullOrEmpty(raw)) return "";
        var sb = new StringBuilder(Math.Min(raw.Length, 220));
        bool lastSpace = true;
        foreach (char ch in raw)
        {
            bool safe = char.IsLetterOrDigit(ch) || ch == ',' || ch == '.' || ch == '-' ||
                ch == '_' || ch == ':' || ch == '/' || ch == '+' || ch == '\'';
            if (safe)
            {
                sb.Append(ch);
                lastSpace = false;
            }
            else if (!lastSpace)
            {
                sb.Append(' ');
                lastSpace = true;
            }
            if (sb.Length >= 220) break;
        }
        return sb.ToString().Trim();
    }

    private static int Run(string executable, string model, string directory, string language, bool timestamps, bool vad, string prompt, IntPtr sid)
    {
        IntPtr job = CreateJobObject(IntPtr.Zero, IntPtr.Zero);
        Check(job != IntPtr.Zero, "Create Whisper job");
        IntPtr list = IntPtr.Zero, capabilityBytes = IntPtr.Zero, jobBytes = IntPtr.Zero, handleBytes = IntPtr.Zero;
        bool listInitialized = false;
        IntPtr[] handles = new IntPtr[3];
        try
        {
            var limits = new JobLimits();
            limits.Basic.Flags = KillOnJobClose | 0x8 | 0x100;
            limits.Basic.ActiveProcesses = 1;
            limits.ProcessMemory = new UIntPtr(2500000000U);
            Check(SetInformationJobObject(job, JobExtendedLimits, ref limits, (uint)Marshal.SizeOf(typeof(JobLimits))),
                "Limit Whisper job");
            var cpuRate = new CpuRateLimits { ControlFlags = CpuRateEnable | CpuRateHardCap, CpuRate = 9000 };
            SetInformationJobObject(job, JobCpuRateControl, ref cpuRate, (uint)Marshal.SizeOf(typeof(CpuRateLimits)));
            handles[0] = DuplicateStandardHandle(-10);
            handles[1] = DuplicateStandardHandle(-11);
            handles[2] = DuplicateStandardHandle(-12);

            IntPtr listSize = IntPtr.Zero;
            InitializeProcThreadAttributeList(IntPtr.Zero, 3, 0, ref listSize);
            list = Marshal.AllocHGlobal(listSize);
            Check(InitializeProcThreadAttributeList(list, 3, 0, ref listSize), "Initialize launch attributes");
            listInitialized = true;
            int capabilitySize = Marshal.SizeOf(typeof(Capabilities));
            capabilityBytes = Marshal.AllocHGlobal(capabilitySize);
            Marshal.StructureToPtr(new Capabilities { Sid = sid }, capabilityBytes, false);
            AddAttribute(list, SecurityCapabilities, capabilityBytes, capabilitySize);
            jobBytes = Marshal.AllocHGlobal(IntPtr.Size);
            Marshal.WriteIntPtr(jobBytes, job);
            AddAttribute(list, JobList, jobBytes, IntPtr.Size);
            handleBytes = Marshal.AllocHGlobal(IntPtr.Size * handles.Length);
            Marshal.Copy(handles, 0, handleBytes, handles.Length);
            AddAttribute(list, HandleList, handleBytes, IntPtr.Size * handles.Length);

            var startup = new StartupEx {
                Attributes = list, Basic = new Startup {
                    Size = (uint)Marshal.SizeOf(typeof(StartupEx)), Flags = UseStandardHandles,
                    Input = handles[0], Output = handles[1], Error = handles[2]
                }
            };
            int threads = Math.Max(1, Math.Min(12, (Environment.ProcessorCount * 3) / 4));
            var command = new StringBuilder("\"" + executable + "\" -m \"" + model +
                "\" -f - -of unused -l " + language + " -t " + threads + " -np -ng -sns" +
                " -mc 64 --no-speech-thold 0.6 --entropy-thold 2.4 --logprob-thold -1.0" + (timestamps ? "" : " -nt"));
            if (vad) command.Append(" --vad -vm \"" + Path.Combine(directory, "ggml-silero-v6.2.0.bin") + "\" -vt 0.35 -vspd 120 -vsd 600 -vp 360");
            if (!string.IsNullOrEmpty(prompt)) command.Append(" --prompt \"" + prompt + "\"");
            ProcessInfo process;
            Check(CreateProcess(executable, command, IntPtr.Zero, IntPtr.Zero, true,
                ExtendedStartupInfo | NoWindow | BelowNormalPriorityClass,
                IntPtr.Zero, directory, ref startup, out process), "Launch Whisper in AppContainer");
            CloseHandle(process.Thread);
            try
            {
                Check(WaitForSingleObject(process.Process, UInt32.MaxValue) == 0, "Wait for Whisper");
                uint exitCode;
                Check(GetExitCodeProcess(process.Process, out exitCode), "Read Whisper exit code");
                return unchecked((int)exitCode);
            }
            finally { CloseHandle(process.Process); }
        }
        finally
        {
            if (listInitialized) DeleteProcThreadAttributeList(list);
            Marshal.FreeHGlobal(list);
            Marshal.FreeHGlobal(capabilityBytes);
            Marshal.FreeHGlobal(jobBytes);
            Marshal.FreeHGlobal(handleBytes);
            foreach (IntPtr handle in handles) if (handle != IntPtr.Zero) CloseHandle(handle);
            CloseHandle(job);
        }
    }
}
