using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;

public static class LeafdownInstallerShell
{
    [ComImport, Guid("973810ae-9599-4b88-9e4d-6ee98c9552da")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IEnumAssocHandlers
    {
        [PreserveSig] int Next(uint count, out IAssocHandler handler, out uint fetched);
    }

    [ComImport, Guid("f04061ac-1659-4a3f-a954-775aa57fc083")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAssocHandler
    {
        [PreserveSig] int GetName([MarshalAs(UnmanagedType.LPWStr)] out string name);
        [PreserveSig] int GetUIName([MarshalAs(UnmanagedType.LPWStr)] out string name);
        [PreserveSig] int GetIconLocation([MarshalAs(UnmanagedType.LPWStr)] out string path, out int index);
        [PreserveSig] int IsRecommended();
        [PreserveSig] int MakeDefault([MarshalAs(UnmanagedType.LPWStr)] string description);
        [PreserveSig] int Invoke(IDataObject data);
    }

    [ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellItem
    {
        [PreserveSig] int BindToHandler(IntPtr context, ref Guid handler, ref Guid iid, out IDataObject data);
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern int SHAssocEnumHandlers(string extension, uint filter, out IEnumAssocHandlers handlers);

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern int SHCreateItemFromParsingName(string path, IntPtr context, ref Guid iid, out IShellItem item);

    [DllImport("shlwapi.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern int AssocQueryStringW(uint flags, uint kind, string association, string verb,
        StringBuilder value, ref uint length);

    [DllImport("shell32.dll", ExactSpelling = true)]
    private static extern void SHChangeNotify(int change, uint flags, IntPtr first, IntPtr second);

    public static void UpdateAssociations()
    {
        SHChangeNotify(0x08000000, 0x1000, IntPtr.Zero, IntPtr.Zero);
    }

    public static string DefaultExecutable(string extension)
    {
        var value = new StringBuilder(32768);
        uint length = (uint)value.Capacity;
        Marshal.ThrowExceptionForHR(AssocQueryStringW(0, 2, extension, "open", value, ref length));
        return value.ToString();
    }

    private static IAssocHandler FindHandler(string extension, string executable)
    {
        IEnumAssocHandlers handlers;
        Marshal.ThrowExceptionForHR(SHAssocEnumHandlers(extension, 0, out handlers));
        IAssocHandler handler;
        uint fetched;
        int result;
        while ((result = handlers.Next(1, out handler, out fetched)) == 0 && fetched == 1)
        {
            string name;
            if (handler.GetName(out name) == 0 && String.Equals(name, executable, StringComparison.OrdinalIgnoreCase))
                return handler;
        }
        Marshal.ThrowExceptionForHR(result);
        return null;
    }

    public static bool OffersOpenWith(string extension, string executable)
    {
        return FindHandler(extension, executable) != null;
    }

    public static void OpenWith(string file, string executable)
    {
        var handler = FindHandler(Path.GetExtension(file), executable);
        if (handler == null)
            throw new InvalidOperationException("The Windows Shell did not offer the installed Leafdown handler for " + file);

        var shellItemId = typeof(IShellItem).GUID;
        var dataObjectId = typeof(IDataObject).GUID;
        var dataHandlerId = new Guid("b8c0bd9f-ed24-455c-83e6-d5390c4fe8c4");
        IShellItem item;
        IDataObject data;
        Marshal.ThrowExceptionForHR(SHCreateItemFromParsingName(file, IntPtr.Zero, ref shellItemId, out item));
        Marshal.ThrowExceptionForHR(item.BindToHandler(IntPtr.Zero, ref dataHandlerId, ref dataObjectId, out data));
        Marshal.ThrowExceptionForHR(handler.Invoke(data));
    }
}
