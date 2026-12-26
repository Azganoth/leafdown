use std::{fs, path::PathBuf};

use super::{Error, Result, Scope, Transaction, fingerprint_bytes, hosted::directory_revision};

const MAX_ENTRIES: usize = 2048;
const MAX_TREE_BYTES: usize = 64 * 1024 * 1024;

struct Item {
    path: String,
    directory: bool,
    revision: String,
}

pub(crate) struct Tree {
    source: String,
    items: Vec<Item>,
}

impl Scope {
    pub(crate) fn tree(
        &self,
        source: &str,
        mut check: impl FnMut(&str, bool) -> Result<()>,
    ) -> Result<Tree> {
        let mut pending = vec![(source.to_owned(), true)];
        let mut items = Vec::new();
        let mut bytes = 0;
        while let Some((path, directory)) = pending.pop() {
            check(&path, directory)?;
            let revision = if directory {
                let folder = self.directory(&path)?;
                for entry in fs::read_dir(&folder.path)? {
                    if items.len() + pending.len() + 1 >= MAX_ENTRIES {
                        return Err(Error::TooLarge);
                    }
                    let entry = entry?;
                    let name = entry.file_name().into_string().map_err(|_| Error::Denied)?;
                    pending.push((format!("{path}/{name}"), entry.file_type()?.is_dir()));
                }
                folder.revision()?
            } else {
                let doc = self.resolve(&path, false)?.read()?;
                if doc.companion {
                    return Err(Error::Denied);
                }
                bytes += doc.bytes.len();
                if bytes > MAX_TREE_BYTES {
                    return Err(Error::TooLarge);
                }
                doc.revision
            };
            items.push(Item {
                path,
                directory,
                revision,
            });
        }
        items.sort_unstable_by(|a, b| a.path.cmp(&b.path));
        Ok(Tree {
            source: source.to_owned(),
            items,
        })
    }
}

impl Tree {
    pub(crate) fn children(&self) -> impl Iterator<Item = (&str, bool)> {
        self.items.iter().filter_map(|item| {
            let relative = item.path.strip_prefix(&self.source)?.strip_prefix('/')?;
            (!relative.contains('/')).then_some((item.path.as_str(), item.directory))
        })
    }

    pub(crate) fn revision(&self) -> String {
        let mut state = String::new();
        for item in &self.items {
            state.push_str(&item.revision);
        }
        fingerprint_bytes(state.as_bytes())
    }

    pub(crate) fn apply(self, scope: &Scope, destination: Option<&str>) -> Result<()> {
        let target = destination.map(|to| scope.resolve(to, true)).transpose()?;
        let tx = Transaction::new()?;
        for item in &self.items {
            let entry = scope.resolve(&item.path, item.directory)?;
            let to = target.as_ref().map(|base| {
                let mut path = PathBuf::from(&base.path);
                if let Some(suffix) = item.path[self.source.len()..].strip_prefix('/') {
                    path.extend(suffix.split('/'));
                }
                path
            });
            if item.directory {
                let current = tx.open_directory(&entry.path)?;
                if directory_revision(&current)? != item.revision {
                    return Err(Error::Conflict);
                }
                if let Some(to) = to {
                    tx.mkdir(&to)?;
                }
            } else {
                entry.transfer_document(&tx, to.as_deref(), &item.revision)?;
            }
        }
        // Removing only empty directories also rejects children introduced after enumeration.
        for item in self.items.iter().rev().filter(|item| item.directory) {
            let entry = scope.resolve(&item.path, true)?;
            let current = tx.open_directory(&entry.path)?;
            if directory_revision(&current)? != item.revision {
                return Err(Error::Conflict);
            }
            drop(current);
            tx.remove_directory(&entry.path)?;
        }
        tx.commit()
    }
}
