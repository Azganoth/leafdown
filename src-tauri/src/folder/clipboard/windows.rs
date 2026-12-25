use std::{io, path::PathBuf, ptr, slice, thread, time::Duration};

use windows_sys::{
    Win32::{
        Foundation::{GlobalFree, HWND},
        System::{
            DataExchange::{
                CloseClipboard, EmptyClipboard, GetClipboardData, GetClipboardSequenceNumber,
                IsClipboardFormatAvailable, OpenClipboard, RegisterClipboardFormatW,
                SetClipboardData,
            },
            Memory::{GMEM_MOVEABLE, GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock},
        },
    },
    core::w,
};

const CF_HDROP: u32 = 15;
const DROPFILES_SIZE: usize = 20;
const COPY: u32 = 1;
const MOVE: u32 = 2;
const OPEN_RETRIES: usize = 5;
const MAX_BYTES: usize = 16 * 1024 * 1024;

pub(super) struct Clipboard {
    effect: u32,
}

impl Drop for Clipboard {
    fn drop(&mut self) {
        unsafe { CloseClipboard() };
    }
}

pub(super) fn sequence() -> u32 {
    unsafe { GetClipboardSequenceNumber() }
}

impl Clipboard {
    pub(super) fn open(owner: HWND) -> io::Result<Self> {
        let effect = unsafe { RegisterClipboardFormatW(w!("Preferred DropEffect")) };
        if effect == 0 {
            return Err(io::Error::last_os_error());
        }
        for attempt in 0..=OPEN_RETRIES {
            if attempt != 0 {
                thread::sleep(Duration::from_millis(10));
            }
            if unsafe { OpenClipboard(owner) } != 0 {
                return Ok(Self { effect });
            }
        }
        Err(io::Error::last_os_error())
    }

    pub(super) fn read(&self) -> Option<(Vec<PathBuf>, bool)> {
        if unsafe { IsClipboardFormatAvailable(CF_HDROP) } == 0 {
            return None;
        }
        let paths = decode(&self.bytes(CF_HDROP)?)?;
        let cut = if unsafe { IsClipboardFormatAvailable(self.effect) } != 0 {
            let effect = self.bytes(self.effect)?;
            cut_intent(&effect)?
        } else {
            false
        };
        Some((paths, cut))
    }

    fn bytes(&self, format: u32) -> Option<Vec<u8>> {
        // The open clipboard owns the handle. Copy only the locked allocation, never trust
        // offsets or string terminators supplied by another application.
        unsafe {
            let data = GetClipboardData(format);
            if data.is_null() {
                return None;
            }
            let size = GlobalSize(data);
            if !(1..=MAX_BYTES).contains(&size) {
                return None;
            }
            let pointer = GlobalLock(data);
            if pointer.is_null() {
                return None;
            }
            let bytes = slice::from_raw_parts(pointer.cast::<u8>(), size).to_vec();
            GlobalUnlock(data);
            Some(bytes)
        }
    }

    pub(super) fn replace(&self, paths: &[PathBuf], cut: bool) -> io::Result<()> {
        let bytes = encode(paths)?;
        if unsafe { EmptyClipboard() } == 0 {
            return Err(io::Error::last_os_error());
        }
        if !paths.is_empty() {
            let effect = if cut { MOVE } else { COPY };
            self.set(self.effect, &effect.to_le_bytes())?;
            self.set(CF_HDROP, &bytes)?;
        }
        Ok(())
    }

    fn set(&self, format: u32, bytes: &[u8]) -> io::Result<()> {
        // SetClipboardData takes ownership only on success.
        unsafe {
            let data = GlobalAlloc(GMEM_MOVEABLE, bytes.len());
            if data.is_null() {
                return Err(io::Error::last_os_error());
            }
            let pointer = GlobalLock(data);
            if !pointer.is_null() {
                ptr::copy_nonoverlapping(bytes.as_ptr(), pointer.cast(), bytes.len());
                GlobalUnlock(data);
                if !SetClipboardData(format, data).is_null() {
                    return Ok(());
                }
            }
            let error = io::Error::last_os_error();
            GlobalFree(data);
            Err(error)
        }
    }
}

fn cut_intent(effect: &[u8]) -> Option<bool> {
    match u32::from_le_bytes(effect.get(..4)?.try_into().ok()?) {
        MOVE => Some(true),
        flags if flags & COPY != 0 => Some(false),
        _ => None,
    }
}

fn encode(paths: &[PathBuf]) -> io::Result<Vec<u8>> {
    let mut bytes = vec![0; DROPFILES_SIZE];
    bytes[0] = DROPFILES_SIZE as u8;
    bytes[16] = 1; // DROPFILES.fWide
    for path in paths {
        let text = path.to_str().ok_or(io::ErrorKind::InvalidData)?;
        bytes.extend(text.encode_utf16().chain([0]).flat_map(u16::to_le_bytes));
        if bytes.len() + 2 > MAX_BYTES {
            return Err(io::ErrorKind::InvalidData.into());
        }
    }
    bytes.extend([0, 0]);
    Ok(bytes)
}

fn decode(bytes: &[u8]) -> Option<Vec<PathBuf>> {
    let start = u32::from_le_bytes(bytes.get(..4)?.try_into().ok()?) as usize;
    if start < DROPFILES_SIZE || bytes.get(16..20)? == [0; 4] {
        return None;
    }
    let mut paths = Vec::new();
    let mut name = Vec::new();
    for pair in bytes.get(start..)?.chunks_exact(2) {
        let unit = u16::from_le_bytes([pair[0], pair[1]]);
        if unit != 0 {
            name.push(unit);
        } else if name.is_empty() {
            return (!paths.is_empty()).then_some(paths);
        } else {
            let path = PathBuf::from(String::from_utf16(&name).ok()?);
            if !super::valid_path(&path) {
                return None;
            }
            paths.push(path);
            name.clear();
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shell_reads_exported_unicode_paths_in_order() {
        use windows_sys::Win32::UI::Shell::DragQueryFileW;
        let paths = [PathBuf::from(r"C:\one 😀.md"), PathBuf::from(r"D:\二")];
        let bytes = encode(&paths).unwrap();
        unsafe {
            let data = GlobalAlloc(GMEM_MOVEABLE, bytes.len());
            assert!(!data.is_null());
            let pointer = GlobalLock(data);
            assert!(!pointer.is_null());
            ptr::copy_nonoverlapping(bytes.as_ptr(), pointer.cast(), bytes.len());
            GlobalUnlock(data);
            assert_eq!(DragQueryFileW(data, u32::MAX, ptr::null_mut(), 0), 2);
            for (i, path) in paths.iter().enumerate() {
                let mut buf = [0; 100];
                let len = DragQueryFileW(data, i as u32, buf.as_mut_ptr(), 100);
                assert_eq!(
                    PathBuf::from(String::from_utf16(&buf[..len as usize]).unwrap()),
                    *path
                );
            }
            GlobalFree(data);
        }
    }

    #[test]
    fn only_an_explicit_move_may_remove_sources() {
        assert_eq!(cut_intent(&MOVE.to_le_bytes()), Some(true));
        for flags in [COPY, 3, 5] {
            assert_eq!(cut_intent(&flags.to_le_bytes()), Some(false));
        }
        assert_eq!(cut_intent(&4u32.to_le_bytes()), None);
        assert_eq!(cut_intent(&[2]), None);
    }

    #[test]
    fn reads_wide_file_lists_and_rejects_malformed_or_unsafe_entries() {
        let paths = [PathBuf::from(r"C:\one 😀.md"), PathBuf::from(r"D:\二")];
        let mut data = encode(&paths).unwrap();
        assert_eq!(decode(&data).unwrap(), paths);
        assert!(decode(&data[..data.len() - 2]).is_none());
        data[0] = 0;
        assert!(decode(&data).is_none());
        for path in [
            "relative",
            r"C:\",
            r"C:\one\..\two",
            r"C:\file:stream",
            r"\\host\share\file",
        ] {
            assert!(decode(&encode(&[path.into()]).unwrap()).is_none());
        }
    }
}
