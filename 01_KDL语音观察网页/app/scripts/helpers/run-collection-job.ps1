param()
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class KdlJob {
  [StructLayout(LayoutKind.Sequential)] public struct IO_COUNTERS { public ulong a,b,c,d,e,f; }
  [StructLayout(LayoutKind.Sequential)] public struct BASIC_LIMIT { public long a,b; public uint flags; public UIntPtr c,d; public uint e; public UIntPtr f; public uint g,h; }
  [StructLayout(LayoutKind.Sequential)] public struct EXTENDED_LIMIT { public BASIC_LIMIT basic; public IO_COUNTERS io; public UIntPtr a,b,c,d; }
  [StructLayout(LayoutKind.Sequential)] public struct ACCOUNTING { public long a,b,c,d; public uint faults,total,active,terminated; }
  [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)] public struct STARTUP { public int cb; public string reserved,desktop,title; public int x,y,xs,ys,xc,yc,fill,flags; public short show,reserved2; public IntPtr reservedPtr,input,output,error; }
  [StructLayout(LayoutKind.Sequential)] public struct PROCESS { public IntPtr process,thread; public uint pid,tid; }
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr attributes,string name);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job,int type,ref EXTENDED_LIMIT info,uint size);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool CreateProcess(string app,StringBuilder command,IntPtr pa,IntPtr ta,bool inherit,uint flags,IntPtr env,string cwd,ref STARTUP start,out PROCESS process);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job,IntPtr process);
  [DllImport("kernel32.dll",SetLastError=true)] static extern uint ResumeThread(IntPtr thread);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr job,int type,out ACCOUNTING info,uint size,IntPtr needed);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetExitCodeProcess(IntPtr process,out uint code);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool TerminateJobObject(IntPtr job,uint code);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool TerminateProcess(IntPtr process,uint code);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  static IntPtr job=IntPtr.Zero; static PROCESS child;
  static void Need(bool ok) { if(!ok) throw new InvalidOperationException("WIN32_JOB_FAILED_"+Marshal.GetLastWin32Error()); }
  static string Quote(string text) {
    var value=new StringBuilder("\""); int slashes=0;
    foreach(char ch in text) { if(ch=='\\') { slashes++; continue; } if(ch=='\"') { value.Append('\\',slashes*2+1); value.Append(ch); } else { value.Append('\\',slashes); value.Append(ch); } slashes=0; }
    value.Append('\\',slashes*2); value.Append('"'); return value.ToString();
  }
  public static uint Start(string executable,string bootstrap,string definition) {
    job=CreateJobObject(IntPtr.Zero,null); Need(job!=IntPtr.Zero);
    var limits=new EXTENDED_LIMIT(); limits.basic.flags=0x2000; // KILL_ON_JOB_CLOSE; neither breakaway flag is permitted.
    Need(SetInformationJobObject(job,9,ref limits,(uint)Marshal.SizeOf(limits)));
    var startup=new STARTUP(); startup.cb=Marshal.SizeOf(startup);
    var command=new StringBuilder(Quote(executable)+" "+Quote(bootstrap)+" "+Quote(definition));
    Need(CreateProcess(executable,command,IntPtr.Zero,IntPtr.Zero,false,0x08000004,IntPtr.Zero,null,ref startup,out child)); // hidden + suspended
    if(!AssignProcessToJobObject(job,child.process)) { TerminateProcess(child.process,91); Need(false); }
    Need(ResumeThread(child.thread)!=0xffffffff); return child.pid;
  }
  public static uint Active() { ACCOUNTING value; Need(QueryInformationJobObject(job,1,out value,(uint)Marshal.SizeOf(typeof(ACCOUNTING)),IntPtr.Zero)); return value.active; }
  public static uint ExitCode() { uint code; Need(GetExitCodeProcess(child.process,out code)); return code; }
  public static void Abandon() { if(job!=IntPtr.Zero) Need(TerminateJobObject(job,92)); }
  public static void Close() { if(child.thread!=IntPtr.Zero) CloseHandle(child.thread); if(child.process!=IntPtr.Zero) CloseHandle(child.process); if(job!=IntPtr.Zero) CloseHandle(job); job=IntPtr.Zero; }
}
'@
try {
  $request = [Console]::ReadLine() | ConvertFrom-Json
  $childId = [KdlJob]::Start([string]$request.executable,[string]$request.bootstrap,[string]$request.definition)
  [Console]::WriteLine('{"event":"started","processId":' + $childId + '}')
  while ($null -ne ($line = [Console]::ReadLine())) {
    if ($line -eq 'inspect') { [Console]::WriteLine('{"event":"status","activeProcesses":' + [KdlJob]::Active() + ',"exitCode":' + [KdlJob]::ExitCode() + '}') }
    elseif ($line -eq 'close') { if ([KdlJob]::Active() -ne 0) { throw 'JOB_NOT_EMPTY' }; break }
    elseif ($line -eq 'abandon') { [KdlJob]::Abandon(); [Console]::WriteLine('{"event":"abandoned"}'); break }
    else { throw 'UNKNOWN_CONTROL_COMMAND' }
  }
} catch { [Console]::WriteLine('{"event":"failed","code":"MANAGED_PROGRAM_JOB_UNAVAILABLE"}'); exit 1 }
finally { [KdlJob]::Close() }
