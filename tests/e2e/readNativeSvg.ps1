$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class NativeSvgClipboard {
    [DllImport("user32.dll", SetLastError=true)] static extern bool OpenClipboard(IntPtr owner);
    [DllImport("user32.dll")] static extern bool CloseClipboard();
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern uint RegisterClipboardFormat(string name);
    [DllImport("user32.dll")] static extern IntPtr GetClipboardData(uint format);
    [DllImport("kernel32.dll")] static extern UIntPtr GlobalSize(IntPtr memory);
    [DllImport("kernel32.dll")] static extern IntPtr GlobalLock(IntPtr memory);
    [DllImport("kernel32.dll")] static extern bool GlobalUnlock(IntPtr memory);
    public static byte[] Read() {
        bool opened = false;
        for (int i = 0; i < 20 && !opened; i++) {
            opened = OpenClipboard(IntPtr.Zero);
            if (!opened) System.Threading.Thread.Sleep(50);
        }
        if (!opened) throw new InvalidOperationException("OpenClipboard failed");
        try {
            var handle = GetClipboardData(RegisterClipboardFormat("image/svg+xml"));
            if (handle == IntPtr.Zero) throw new InvalidOperationException("Native SVG format missing");
            var size = GlobalSize(handle).ToUInt64();
            if (size == 0 || size > 20 * 1024 * 1024) throw new InvalidOperationException("Invalid native SVG size");
            var pointer = GlobalLock(handle);
            if (pointer == IntPtr.Zero) throw new InvalidOperationException("GlobalLock failed");
            try {
                var bytes = new byte[(int)size];
                Marshal.Copy(pointer, bytes, 0, bytes.Length);
                return bytes;
            } finally { GlobalUnlock(handle); }
        } finally { CloseClipboard(); }
    }
}
'@
[Console]::Write([Convert]::ToBase64String([NativeSvgClipboard]::Read()))
