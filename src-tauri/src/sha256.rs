use std::fmt::Write as _;

use sha2::{Sha256, digest::Output};

pub(crate) fn hex(digest: Output<Sha256>) -> String {
    let mut hex = String::with_capacity(64);
    for byte in digest {
        let _ = write!(hex, "{byte:02x}");
    }
    hex
}
