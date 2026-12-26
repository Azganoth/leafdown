use std::{
    io,
    marker::PhantomData,
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    ptr,
};

use windows_sys::Win32::{
    Foundation::{WAIT_ABANDONED, WAIT_OBJECT_0, WAIT_TIMEOUT},
    System::Threading::{CreateMutexW, ReleaseMutex, WaitForSingleObject},
};

pub(crate) mod files;

// One publication scope covers aliases, directory descendants and both sides of moves.
// Only Leafdown writers observe this mutex. MCP also requires filesystem transactions.
pub(crate) struct Guard(OwnedHandle, PhantomData<*mut ()>);

pub(crate) fn acquire() -> io::Result<Guard> {
    let name = windows_sys::w!("Global\\Leafdown.DocumentPublication");
    let raw = unsafe { CreateMutexW(ptr::null(), 0, name) };
    if raw.is_null() {
        return Err(io::Error::last_os_error());
    }
    let handle = unsafe { OwnedHandle::from_raw_handle(raw) };
    match unsafe { WaitForSingleObject(raw, 30_000) } {
        WAIT_OBJECT_0 | WAIT_ABANDONED => Ok(Guard(handle, PhantomData)),
        WAIT_TIMEOUT => Err(io::ErrorKind::TimedOut.into()),
        _ => Err(io::Error::last_os_error()),
    }
}

impl Drop for Guard {
    fn drop(&mut self) {
        // Mutex ownership belongs to the acquiring thread, so Guard is !Send.
        unsafe { ReleaseMutex(self.0.as_raw_handle()) };
    }
}
