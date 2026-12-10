//! Filesystem identity of a root held by the original resource owner.

use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::path::{Path, PathBuf};

#[derive(Debug)]
pub(crate) struct WorkspaceRoot {
    path: PathBuf,
    directory: File,
    identity: (u64, u64),
    integrity_hash: String,
}

impl WorkspaceRoot {
    pub(crate) fn open(path: &Path) -> Result<Self, String> {
        if !path.is_absolute() {
            return Err("CLIENT_WORKSPACE_ROOT_NOT_ABSOLUTE".into());
        }
        let before = fs::symlink_metadata(path).map_err(|_| "CLIENT_WORKSPACE_ROOT_UNAVAILABLE")?;
        if !before.is_dir() || before.file_type().is_symlink() {
            return Err("CLIENT_WORKSPACE_ROOT_NOT_DIRECTORY".into());
        }
        let canonical = fs::canonicalize(path).map_err(|_| "CLIENT_WORKSPACE_ROOT_UNAVAILABLE")?;
        let directory = open_directory(&canonical)?;
        let identity = directory_identity(&directory)?;
        // Resolve again after opening: a pathname replacement cannot supply
        // a grant for the previously observed root.
        let current = open_directory(&canonical)?;
        if directory_identity(&current)? != identity
            || fs::canonicalize(path).map_err(|_| "CLIENT_WORKSPACE_ROOT_UNAVAILABLE")? != canonical
        {
            return Err("CLIENT_WORKSPACE_ROOT_CHANGED".into());
        }
        let locator = canonical.to_str().ok_or("CLIENT_WORKSPACE_ROOT_NOT_UTF8")?;
        let mut hash = Sha256::new();
        hash.update(b"workspace\0filesystem-identity\0");
        hash.update((locator.len() as u64).to_be_bytes());
        hash.update(locator.as_bytes());
        hash.update(identity.0.to_be_bytes());
        hash.update(identity.1.to_be_bytes());
        Ok(Self {
            path: canonical,
            directory,
            identity,
            integrity_hash: hex::encode(hash.finalize()),
        })
    }

    pub(crate) fn path(&self) -> &Path {
        &self.path
    }

    pub(crate) fn integrity_hash(&self) -> &str {
        &self.integrity_hash
    }

    pub(crate) fn verify(&self) -> Result<(), String> {
        if directory_identity(&self.directory)? != self.identity {
            return Err("CLIENT_WORKSPACE_ROOT_CHANGED".into());
        }
        let current = Self::open(&self.path)?;
        if current.integrity_hash != self.integrity_hash {
            return Err("CLIENT_WORKSPACE_ROOT_CHANGED".into());
        }
        Ok(())
    }

    /// Spawn from the held directory rather than resolving its pathname again.
    /// Windows keeps the no-delete-sharing directory handle through join.
    pub(crate) fn bind_command(&self, command: &mut std::process::Command) -> Result<(), String> {
        self.verify()?;
        command.current_dir(&self.path);
        #[cfg(unix)]
        {
            use std::os::fd::AsRawFd;
            use std::os::unix::process::CommandExt;
            let directory = self
                .directory
                .try_clone()
                .map_err(|_| "CLIENT_WORKSPACE_ROOT_UNAVAILABLE")?;
            unsafe {
                command.pre_exec(move || {
                    if libc::fchdir(directory.as_raw_fd()) != 0 {
                        return Err(std::io::Error::last_os_error());
                    }
                    Ok(())
                });
            }
        }
        Ok(())
    }
}

#[cfg(unix)]
fn open_directory(path: &Path) -> Result<File, String> {
    use std::os::unix::fs::OpenOptionsExt;
    OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(path)
        .map_err(|_| "CLIENT_WORKSPACE_ROOT_UNAVAILABLE".into())
}

#[cfg(unix)]
fn directory_identity(directory: &File) -> Result<(u64, u64), String> {
    use std::os::unix::fs::MetadataExt;
    let metadata = directory
        .metadata()
        .map_err(|_| "CLIENT_WORKSPACE_ROOT_UNAVAILABLE")?;
    if !metadata.is_dir() {
        return Err("CLIENT_WORKSPACE_ROOT_NOT_DIRECTORY".into());
    }
    Ok((metadata.dev(), metadata.ino()))
}

#[cfg(windows)]
fn open_directory(path: &Path) -> Result<File, String> {
    use std::os::windows::fs::OpenOptionsExt;
    use windows_sys::Win32::Storage::FileSystem::{
        FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ, FILE_SHARE_WRITE,
    };
    // The held root cannot be renamed/deleted before the execution joins.
    OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)
        .map_err(|_| "CLIENT_WORKSPACE_ROOT_UNAVAILABLE".into())
}

#[cfg(windows)]
fn directory_identity(directory: &File) -> Result<(u64, u64), String> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_DIRECTORY,
        FILE_ATTRIBUTE_REPARSE_POINT,
    };
    let mut information: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
    if unsafe { GetFileInformationByHandle(directory.as_raw_handle(), &mut information) } == 0 {
        return Err("CLIENT_WORKSPACE_ROOT_UNAVAILABLE".into());
    }
    if information.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY == 0
        || information.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0
    {
        return Err("CLIENT_WORKSPACE_ROOT_NOT_DIRECTORY".into());
    }
    Ok((
        u64::from(information.dwVolumeSerialNumber),
        (u64::from(information.nFileIndexHigh) << 32) | u64::from(information.nFileIndexLow),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn original_directory_identity_survives_file_edits() {
        let path = std::env::temp_dir().join(format!("peers-workspace-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&path).unwrap();
        let root = WorkspaceRoot::open(&path).unwrap();
        fs::write(path.join("file.txt"), "original").unwrap();
        root.verify().unwrap();
        assert_eq!(
            root.integrity_hash(),
            WorkspaceRoot::open(&path).unwrap().integrity_hash()
        );
        drop(root);
        fs::remove_dir_all(path).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn replacement_at_the_same_path_cannot_restore_original_root() {
        let path = std::env::temp_dir().join(format!("peers-workspace-{}", uuid::Uuid::new_v4()));
        let moved = path.with_extension("original");
        fs::create_dir(&path).unwrap();
        let root = WorkspaceRoot::open(&path).unwrap();
        fs::rename(&path, &moved).unwrap();
        fs::create_dir(&path).unwrap();
        let replacement = WorkspaceRoot::open(&path).unwrap();
        assert_ne!(root.integrity_hash(), replacement.integrity_hash());
        assert_eq!(root.verify().unwrap_err(), "CLIENT_WORKSPACE_ROOT_CHANGED");
        drop((root, replacement));
        fs::remove_dir(path).unwrap();
        fs::remove_dir(moved).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_link_cannot_replace_the_granted_root() {
        use std::os::unix::fs::symlink;
        let path = std::env::temp_dir().join(format!("peers-workspace-{}", uuid::Uuid::new_v4()));
        let moved = path.with_extension("original");
        fs::create_dir(&path).unwrap();
        let root = WorkspaceRoot::open(&path).unwrap();
        fs::rename(&path, &moved).unwrap();
        symlink(&moved, &path).unwrap();
        assert_eq!(
            root.verify().unwrap_err(),
            "CLIENT_WORKSPACE_ROOT_NOT_DIRECTORY"
        );
        fs::remove_file(path).unwrap();
        drop(root);
        fs::remove_dir(moved).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn held_windows_root_refuses_rename_and_releases_on_drop() {
        let path = std::env::temp_dir().join(format!("peers-workspace-{}", uuid::Uuid::new_v4()));
        let moved = path.with_extension("original");
        fs::create_dir(&path).unwrap();
        let root = WorkspaceRoot::open(&path).unwrap();
        assert!(fs::rename(&path, &moved).is_err());
        assert!(fs::remove_dir(&path).is_err());
        root.verify().unwrap();
        drop(root);
        fs::rename(&path, &moved).unwrap();
        fs::remove_dir(moved).unwrap();
    }
}
