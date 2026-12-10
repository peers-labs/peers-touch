//! Validate the prepared Go binary against Cargo's actual target, including
//! each Tauri universal build slice. A caller-selected path is not target proof.

use std::io::Read;

pub fn bind() {
    println!("cargo:rerun-if-env-changed=PT_NATIVE_RUNTIME_HELPER");
    let Some(path) = std::env::var_os("PT_NATIVE_RUNTIME_HELPER") else { return };
    let path = std::path::PathBuf::from(path);
    assert!(path.is_absolute(), "native runtime helper path must be absolute");
    let mut body = Vec::new();
    std::fs::File::open(&path).expect("prepared native runtime helper is missing")
        .take(64 * 1024).read_to_end(&mut body).expect("read native runtime helper header");
    let target = std::env::var("TARGET").expect("Cargo TARGET");
    assert!(matches_target(&body, &target), "native runtime helper differs from Rust target {target}");
    println!("cargo:rerun-if-changed={}", path.display());
    println!("cargo:rustc-env=PT_NATIVE_RUNTIME_HELPER={}", path.display());
}

fn u32_at(body: &[u8], offset: usize, big: bool) -> Option<u32> {
    let bytes: [u8; 4] = body.get(offset..offset.checked_add(4)?)?.try_into().ok()?;
    Some(if big { u32::from_be_bytes(bytes) } else { u32::from_le_bytes(bytes) })
}

pub fn matches_target(body: &[u8], target: &str) -> bool {
    let (elf, pe, mach) = if target.starts_with("x86_64-") { (62, 0x8664, 0x0100_0007) }
        else if target.starts_with("aarch64-") { (183, 0xaa64, 0x0100_000c) }
        else { return false };
    if target.contains("-linux-") {
        return body.starts_with(b"\x7fELF") && body.get(4) == Some(&2) && body.get(5) == Some(&1)
            && body.get(18..20) == Some(&(elf as u16).to_le_bytes()[..]);
    }
    if target.contains("-windows-") {
        if !body.starts_with(b"MZ") { return false }
        let Some(offset) = u32_at(body, 60, false).map(|value| value as usize) else { return false };
        return body.get(offset..offset.saturating_add(4)) == Some(&b"PE\0\0"[..])
            && body.get(offset.saturating_add(4)..offset.saturating_add(6)) == Some(&(pe as u16).to_le_bytes()[..]);
    }
    if !target.ends_with("-apple-darwin") { return false }
    if body.starts_with(b"\xcf\xfa\xed\xfe") {
        return u32_at(body, 4, false) == Some(mach);
    }
    let stride = if body.starts_with(b"\xca\xfe\xba\xbe") { 20 }
        else if body.starts_with(b"\xca\xfe\xba\xbf") { 32 } else { return false };
    let Some(count) = u32_at(body, 4, true).filter(|count| *count > 0 && *count <= 8) else { return false };
    (0..count as usize).any(|i| u32_at(body, 8 + i * stride, true) == Some(mach))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn binary_header_refuses_other_os_and_architecture() {
        let mut elf = vec![0; 64];
        elf[..6].copy_from_slice(b"\x7fELF\x02\x01");
        elf[18..20].copy_from_slice(&62u16.to_le_bytes());
        assert!(matches_target(&elf, "x86_64-unknown-linux-gnu"));
        assert!(!matches_target(&elf, "aarch64-unknown-linux-gnu"));
        assert!(!matches_target(&elf, "x86_64-pc-windows-msvc"));
        let mut pe = vec![0; 256];
        pe[..2].copy_from_slice(b"MZ");
        pe[60..64].copy_from_slice(&128u32.to_le_bytes());
        pe[128..132].copy_from_slice(b"PE\0\0");
        pe[132..134].copy_from_slice(&0xaa64u16.to_le_bytes());
        assert!(matches_target(&pe, "aarch64-pc-windows-msvc"));
        assert!(!matches_target(&pe, "x86_64-pc-windows-msvc"));
        pe[60..64].copy_from_slice(&u32::MAX.to_le_bytes());
        assert!(!matches_target(&pe, "aarch64-pc-windows-msvc"));
    }

    #[test]
    fn universal_binary_requires_the_actual_rust_slice() {
        let mut fat = vec![0; 48];
        fat[..4].copy_from_slice(b"\xca\xfe\xba\xbe");
        fat[4..8].copy_from_slice(&2u32.to_be_bytes());
        fat[8..12].copy_from_slice(&0x0100_0007u32.to_be_bytes());
        fat[28..32].copy_from_slice(&0x0100_000cu32.to_be_bytes());
        assert!(matches_target(&fat, "x86_64-apple-darwin"));
        assert!(matches_target(&fat, "aarch64-apple-darwin"));
        assert!(!matches_target(&fat, "aarch64-pc-windows-msvc"));
        fat[4..8].copy_from_slice(&1u32.to_be_bytes());
        assert!(!matches_target(&fat, "aarch64-apple-darwin"));
        assert!(!matches_target(b"\xca\xfe\xba\xbe", "aarch64-apple-darwin"));
    }
}
