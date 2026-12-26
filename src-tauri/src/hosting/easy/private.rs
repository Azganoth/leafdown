use std::{
    fs::{self, File, OpenOptions},
    io::{self, Write},
    os::windows::{
        ffi::OsStrExt,
        fs::OpenOptionsExt,
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
    },
    path::{Path, PathBuf},
    ptr::{addr_of, null_mut},
};

use uuid::Uuid;
use windows_sys::Win32::{
    Foundation::{ERROR_ALREADY_EXISTS, GetLastError, LocalFree},
    Security::{
        ACCESS_ALLOWED_ACE,
        Authorization::{
            ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW,
            GetNamedSecurityInfoW, SE_FILE_OBJECT,
        },
        CONTAINER_INHERIT_ACE, DACL_SECURITY_INFORMATION, EqualSid, GetAce,
        GetSecurityDescriptorControl, GetTokenInformation, INHERIT_ONLY_ACE,
        NO_PROPAGATE_INHERIT_ACE, OBJECT_INHERIT_ACE, OWNER_SECURITY_INFORMATION, PSID,
        SE_DACL_PROTECTED, SECURITY_ATTRIBUTES, TOKEN_QUERY, TOKEN_USER, TokenUser,
    },
    Storage::FileSystem::{
        BY_HANDLE_FILE_INFORMATION, CreateDirectoryW, FILE_ALL_ACCESS, GetFileInformationByHandle,
    },
    System::{
        SystemServices::ACCESS_ALLOWED_ACE_TYPE,
        Threading::{GetCurrentProcess, OpenProcessToken},
    },
};

use super::Error;
use crate::{mutation::files::Root, revision_history::is_link};

fn wide(path: &Path) -> Vec<u16> {
    path.as_os_str().encode_wide().chain([0]).collect()
}

struct User(Vec<usize>);

impl User {
    fn current() -> Result<Self, Error> {
        let mut token = null_mut();
        let mut size = 0;
        unsafe {
            if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
                return Err(Error::Storage);
            }
            let token = OwnedHandle::from_raw_handle(token);
            GetTokenInformation(token.as_raw_handle(), TokenUser, null_mut(), 0, &mut size);
            let mut buffer = vec![0usize; (size as usize).div_ceil(size_of::<usize>())];
            if size == 0
                || GetTokenInformation(
                    token.as_raw_handle(),
                    TokenUser,
                    buffer.as_mut_ptr().cast(),
                    size,
                    &mut size,
                ) == 0
            {
                return Err(Error::Storage);
            }
            Ok(Self(buffer))
        }
    }

    fn sid(&self) -> PSID {
        unsafe { (*self.0.as_ptr().cast::<TOKEN_USER>()).User.Sid }
    }

    fn create(&self, path: &Path) -> Result<(), Error> {
        let mut sid = null_mut();
        let mut descriptor = null_mut();
        unsafe {
            if ConvertSidToStringSidW(self.sid(), &mut sid) == 0 {
                return Err(Error::Storage);
            }
            let mut length = 0;
            while *sid.add(length) != 0 {
                length += 1;
            }
            let id = String::from_utf16_lossy(std::slice::from_raw_parts(sid, length));
            LocalFree(sid.cast());
            let sddl = wide(Path::new(&format!("D:P(A;OICI;FA;;;{id})")));
            if ConvertStringSecurityDescriptorToSecurityDescriptorW(
                sddl.as_ptr(),
                1,
                &mut descriptor,
                null_mut(),
            ) == 0
            {
                return Err(Error::Storage);
            }
            let attributes = SECURITY_ATTRIBUTES {
                nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
                lpSecurityDescriptor: descriptor,
                bInheritHandle: 0,
            };
            let ok = CreateDirectoryW(wide(path).as_ptr(), &attributes) != 0
                || GetLastError() == ERROR_ALREADY_EXISTS;
            LocalFree(descriptor);
            if !ok {
                return Err(Error::Storage);
            }
        }
        self.check(path, true)
    }

    fn check(&self, path: &Path, root: bool) -> Result<(), Error> {
        let meta = path.symlink_metadata()?;
        if is_link(&meta) || (root && !meta.is_dir()) {
            return Err(Error::Storage);
        }
        if meta.is_file() {
            let file = File::open(path)?;
            let mut info = BY_HANDLE_FILE_INFORMATION::default();
            if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0
                || info.nNumberOfLinks != 1
                || meta.len() > 256 * 1024
            {
                return Err(Error::Storage);
            }
        }
        let (mut owner, mut acl, mut descriptor, mut raw) =
            (null_mut(), null_mut(), null_mut(), null_mut());
        let (mut control, mut revision) = (0, 0);
        unsafe {
            if GetNamedSecurityInfoW(
                wide(path).as_ptr(),
                SE_FILE_OBJECT,
                OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION,
                &mut owner,
                null_mut(),
                &mut acl,
                null_mut(),
                &mut descriptor,
            ) != 0
            {
                return Err(Error::Storage);
            }
            let valid = !owner.is_null()
                && EqualSid(owner, self.sid()) != 0
                && !acl.is_null()
                && (*acl).AceCount == 1
                && GetSecurityDescriptorControl(descriptor, &mut control, &mut revision) != 0
                && (!root || control & SE_DACL_PROTECTED != 0)
                && GetAce(acl, 0, &mut raw) != 0
                && {
                    let ace = raw.cast::<ACCESS_ALLOWED_ACE>();
                    let flags = u32::from((*ace).Header.AceFlags);
                    let both = OBJECT_INHERIT_ACE | CONTAINER_INHERIT_ACE;
                    u32::from((*ace).Header.AceType) == ACCESS_ALLOWED_ACE_TYPE
                        && flags & (INHERIT_ONLY_ACE | NO_PROPAGATE_INHERIT_ACE) == 0
                        && (!meta.is_dir() || flags & both == both)
                        && (*ace).Mask == FILE_ALL_ACCESS
                        && EqualSid(addr_of!((*ace).SidStart).cast_mut().cast(), self.sid()) != 0
                };
            LocalFree(descriptor);
            valid.then_some(()).ok_or(Error::Storage)
        }
    }
}

pub(in crate::hosting) struct Store {
    pub(super) path: PathBuf,
    user: User,
    pub(super) lock: File,
}

impl Store {
    pub(super) fn open(local: &Path) -> Result<Self, Error> {
        fs::create_dir_all(local)?;
        let parent = Root::new(local.to_owned()).map_err(|_| Error::Storage)?;
        let path = parent.path().join("easy-hosting");
        let user = User::current()?;
        user.create(&path)?;
        let lock = OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .share_mode(0)
            .open(path.join("manager.lock"))
            .map_err(|_| Error::Busy)?;
        Ok(Self { path, user, lock })
    }

    pub(super) fn load(&self) -> Result<super::State, Error> {
        let path = self.path.join("state.json");
        match path.symlink_metadata() {
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(super::State::default()),
            Err(e) => Err(e.into()),
            Ok(_) => {
                self.user.check(&path, false)?;
                serde_json::from_slice(&fs::read(path)?).map_err(|_| Error::Storage)
            }
        }
    }

    pub(super) fn save(&self, state: &super::State) -> Result<(), Error> {
        let data = serde_json::to_vec(state).map_err(|_| Error::Storage)?;
        if data.len() > 256 * 1024 {
            return Err(Error::Storage);
        }
        let temp = self.path.join(Uuid::new_v4().to_string());
        let mut file = File::create_new(&temp)?;
        file.write_all(&data)?;
        file.sync_all()?;
        drop(file);
        fs::rename(temp, self.path.join("state.json"))?;
        Ok(())
    }

    pub(super) fn validate(&self, dir: &Path) -> Result<(), Error> {
        if dir.parent() != Some(self.path.as_path()) || !dir.is_dir() {
            return Err(Error::Storage);
        }
        self.tree(dir, None, 3)
    }

    fn tree(&self, path: &Path, copy: Option<&Path>, depth: usize) -> Result<(), Error> {
        self.user.check(path, false)?;
        if path.is_file() {
            if let Some(to) = copy {
                File::create_new(to)?.write_all(&fs::read(path)?)?;
            }
        } else {
            if depth == 0 {
                return Err(Error::Storage);
            }
            if let Some(to) = copy {
                fs::create_dir(to)?;
            }
            for entry in fs::read_dir(path)? {
                let entry = entry?;
                self.tree(
                    &entry.path(),
                    copy.map(|to| to.join(entry.file_name())).as_deref(),
                    depth - 1,
                )?;
            }
        }
        Ok(())
    }

    pub(super) fn stage(&self, source: &Path, target: &Path) -> Result<(), Error> {
        if target.symlink_metadata().is_ok() {
            self.validate(target)?;
            fs::remove_dir_all(target)?;
        }
        self.tree(source, Some(target), 3)
    }
}

#[cfg(test)]
pub(super) struct TestOwner;

#[cfg(test)]
impl TestOwner {
    // Elevated runners can assign new files to Administrators. Model the Desktop
    // user's default owner on this test thread without relaxing storage checks.
    pub(super) fn current_user() -> Self {
        use windows_sys::Win32::{
            Security::{
                DuplicateTokenEx, SecurityImpersonation, SetTokenInformation, TOKEN_ADJUST_DEFAULT,
                TOKEN_DUPLICATE, TOKEN_IMPERSONATE, TOKEN_OWNER, TokenImpersonation, TokenOwner,
            },
            System::Threading::SetThreadToken,
        };
        let user = User::current().unwrap();
        let owner = TOKEN_OWNER { Owner: user.sid() };
        let mut process = null_mut();
        let mut thread = null_mut();
        unsafe {
            assert_ne!(
                OpenProcessToken(GetCurrentProcess(), TOKEN_DUPLICATE, &mut process),
                0
            );
            let process = OwnedHandle::from_raw_handle(process);
            assert_ne!(
                DuplicateTokenEx(
                    process.as_raw_handle(),
                    TOKEN_ADJUST_DEFAULT | TOKEN_IMPERSONATE | TOKEN_QUERY,
                    std::ptr::null(),
                    SecurityImpersonation,
                    TokenImpersonation,
                    &mut thread
                ),
                0
            );
            let thread = OwnedHandle::from_raw_handle(thread);
            assert_ne!(
                SetTokenInformation(
                    thread.as_raw_handle(),
                    TokenOwner,
                    addr_of!(owner).cast(),
                    size_of::<TOKEN_OWNER>() as u32
                ),
                0
            );
            assert_ne!(SetThreadToken(std::ptr::null(), thread.as_raw_handle()), 0);
        }
        Self
    }
}

#[cfg(test)]
impl Drop for TestOwner {
    fn drop(&mut self) {
        assert_ne!(unsafe { windows_sys::Win32::Security::RevertToSelf() }, 0);
    }
}
