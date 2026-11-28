//! The OS machine id behind the install fingerprint (OK-157 AC1; architecture §5.3, §6.2).
//!
//! | OS | Source |
//! |---|---|
//! | macOS | `IOPlatformUUID` (`ioreg -rd1 -c IOPlatformExpertDevice`) |
//! | Windows | `HKLM\SOFTWARE\Microsoft\Cryptography\MachineGuid` (`reg query`, 64-bit view) |
//! | Linux | `/etc/machine-id`, else `/var/lib/dbus/machine-id` |
//!
//! The id itself never leaves the computer: only
//! [`rd_agent_core::device_key::install_fingerprint`] of it is sent, and the server keeps only an
//! HMAC of that. Each OS's parser is a pure function, tested on every OS with a stubbed source.

use std::path::Path;

use rd_agent_core::api::Os;

/// Where the machine id is read from: files and command output (stubbed in tests).
pub trait MachineIdSource {
    /// A file's contents, if it can be read.
    fn read_file(&self, path: &Path) -> Option<String>;
    /// A command's standard output, if it ran and succeeded.
    fn run(&self, program: &str, args: &[&str]) -> Option<String>;
}

/// The real computer.
#[derive(Debug, Default, Clone, Copy)]
pub struct SystemSource;

impl MachineIdSource for SystemSource {
    fn read_file(&self, path: &Path) -> Option<String> {
        std::fs::read_to_string(path).ok()
    }
    fn run(&self, program: &str, args: &[&str]) -> Option<String> {
        let out = std::process::Command::new(program)
            .args(args)
            .stdin(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .output()
            .ok()?;
        out.status
            .success()
            .then(|| String::from_utf8_lossy(&out.stdout).into_owned())
    }
}

/// `"IOPlatformUUID" = "564D…"` in `ioreg` output.
pub fn parse_ioreg(output: &str) -> Option<String> {
    output
        .lines()
        .find(|l| l.contains("\"IOPlatformUUID\""))
        .and_then(|l| l.split('=').nth(1))
        .map(|v| v.trim().trim_matches('"').trim().to_owned())
        .filter(|v| !v.is_empty())
}

/// `MachineGuid    REG_SZ    1b2c…` in `reg query` output.
pub fn parse_reg_query(output: &str) -> Option<String> {
    output
        .lines()
        .map(str::trim)
        .find(|l| l.starts_with("MachineGuid"))
        .and_then(|l| l.split_whitespace().nth(2))
        .map(str::to_owned)
}

/// The first non-empty line of `/etc/machine-id`.
pub fn parse_machine_id_file(contents: &str) -> Option<String> {
    contents
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .map(str::to_owned)
}

/// This OS's machine id from `src`, `None` when it can't be read.
pub fn machine_id(os: Os, src: &dyn MachineIdSource) -> Option<String> {
    match os {
        Os::Macos => src
            .run("ioreg", &["-rd1", "-c", "IOPlatformExpertDevice"])
            .as_deref()
            .and_then(parse_ioreg),
        Os::Windows => src
            .run(
                "reg",
                &[
                    "query",
                    r"HKLM\SOFTWARE\Microsoft\Cryptography",
                    "/v",
                    "MachineGuid",
                    "/reg:64",
                ],
            )
            .as_deref()
            .and_then(parse_reg_query),
        Os::Linux => ["/etc/machine-id", "/var/lib/dbus/machine-id"]
            .iter()
            .find_map(|p| {
                src.read_file(Path::new(p))
                    .as_deref()
                    .and_then(parse_machine_id_file)
            }),
    }
}

/// The install fingerprint for `os` from `src` (OK-157 AC1).
pub fn install_fingerprint_with(os: Os, src: &dyn MachineIdSource) -> Option<String> {
    machine_id(os, src).and_then(|id| rd_agent_core::device_key::install_fingerprint(&id))
}

/// This computer's install fingerprint, `None` (and a log line) when its machine id can't be read.
pub fn install_fingerprint() -> Option<String> {
    let fp = install_fingerprint_with(Os::current(), &SystemSource);
    if fp.is_none() {
        log::warn!("could not read this computer's machine id; connecting without a fingerprint");
    }
    fp
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    #[derive(Default)]
    struct Stub {
        files: HashMap<String, String>,
        commands: HashMap<String, String>,
    }

    impl MachineIdSource for Stub {
        fn read_file(&self, path: &Path) -> Option<String> {
            self.files.get(path.to_str()?).cloned()
        }
        fn run(&self, program: &str, args: &[&str]) -> Option<String> {
            self.commands
                .get(&format!("{program} {}", args.join(" ")))
                .cloned()
        }
    }

    fn expected(id: &str) -> Option<String> {
        rd_agent_core::device_key::install_fingerprint(id)
    }

    #[test]
    fn ac1_macos_reads_the_io_platform_uuid() {
        let mut s = Stub::default();
        s.commands.insert(
            "ioreg -rd1 -c IOPlatformExpertDevice".into(),
            "+-o Root  <class IORegistryEntry>\n  {\n    \"IOPlatformSerialNumber\" = \"C02X\"\n    \"IOPlatformUUID\" = \"564D8F1A-1B2C-4D5E-8F90-0123456789AB\"\n  }\n".into(),
        );
        assert_eq!(
            machine_id(Os::Macos, &s).as_deref(),
            Some("564D8F1A-1B2C-4D5E-8F90-0123456789AB")
        );
        assert_eq!(
            install_fingerprint_with(Os::Macos, &s),
            expected("564D8F1A-1B2C-4D5E-8F90-0123456789AB")
        );
        assert_eq!(install_fingerprint_with(Os::Macos, &Stub::default()), None);
    }

    #[test]
    fn ac1_windows_reads_the_machine_guid() {
        let mut s = Stub::default();
        s.commands.insert(
            r"reg query HKLM\SOFTWARE\Microsoft\Cryptography /v MachineGuid /reg:64".into(),
            "\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Cryptography\r\n    MachineGuid    REG_SZ    1b2c3d4e-0000-4000-8000-00000000abcd\r\n\r\n".into(),
        );
        assert_eq!(
            machine_id(Os::Windows, &s).as_deref(),
            Some("1b2c3d4e-0000-4000-8000-00000000abcd")
        );
        assert_eq!(
            install_fingerprint_with(Os::Windows, &s),
            expected("1b2c3d4e-0000-4000-8000-00000000abcd")
        );
    }

    #[test]
    fn ac1_linux_reads_etc_machine_id_then_dbus() {
        let mut s = Stub::default();
        s.files.insert(
            "/var/lib/dbus/machine-id".into(),
            "0123456789abcdef0123456789abcdef\n".into(),
        );
        // The vector of rd_agent_core::device_key (computed with node:crypto).
        assert_eq!(
            install_fingerprint_with(Os::Linux, &s).as_deref(),
            Some("2440ea3dd3461e24f7a7fdfec3a3dff2fff8d43c0ed729a999834e8c14b924b4")
        );
        s.files.insert(
            "/etc/machine-id".into(),
            "ffffffffffffffffffffffffffffffff\n".into(),
        );
        assert_eq!(
            machine_id(Os::Linux, &s).as_deref(),
            Some("ffffffffffffffffffffffffffffffff")
        );
        s.files.insert("/etc/machine-id".into(), "\n".into());
        assert_eq!(
            machine_id(Os::Linux, &s).as_deref(),
            Some("0123456789abcdef0123456789abcdef")
        );
    }

    #[test]
    fn the_real_source_on_this_computer_gives_a_hex_fingerprint_or_none() {
        if let Some(fp) = install_fingerprint_with(Os::current(), &SystemSource) {
            assert_eq!(fp.len(), 64);
        }
    }
}
