use serde::{Deserialize, Serialize};

pub const MAX_CONTAINER_EDIT_BYTES: usize = 5 * 1024 * 1024;
pub const MAX_CONTAINER_TRANSFER_BYTES: usize = 128 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContainerFileEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub is_symlink: bool,
    pub link_target: String,
    pub size: u64,
    pub mode: String,
    pub mtime: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContainerDirListing {
    pub path: String,
    pub entries: Vec<ContainerFileEntry>,
}

pub fn shell_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\"'\"'"))
}

pub fn normalize_container_path(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return "/".to_string();
    }
    let mut parts: Vec<&str> = Vec::new();
    for seg in trimmed.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            s => parts.push(s),
        }
    }
    if parts.is_empty() {
        "/".to_string()
    } else {
        format!("/{}", parts.join("/"))
    }
}

pub fn split_parent_and_name(raw: &str) -> Result<(String, String), String> {
    let norm = normalize_container_path(raw);
    if norm == "/" {
        return Err("不能对根目录执行此操作".to_string());
    }
    match norm.rsplit_once('/') {
        Some(("", name)) => Ok(("/".to_string(), name.to_string())),
        Some((parent, name)) => Ok((parent.to_string(), name.to_string())),
        None => Err("无效的容器文件路径".to_string()),
    }
}

pub fn join_container_path(dir: &str, name: &str) -> String {
    let base = normalize_container_path(dir);
    let clean_name = name.trim().trim_matches('/');
    if clean_name.is_empty() {
        base
    } else if base == "/" {
        format!("/{}", clean_name)
    } else {
        format!("{}/{}", base, clean_name)
    }
}

pub fn parse_ls_output(dir_path: &str, stdout: &str) -> Vec<ContainerFileEntry> {
    let base = normalize_container_path(dir_path);
    let mut entries = Vec::new();
    for raw_line in stdout.lines() {
        let line = raw_line.trim_end_matches('\r');
        if line.is_empty() || line.starts_with("total ") {
            continue;
        }
        let first = line.chars().next().unwrap_or(' ');
        if !matches!(first, '-' | 'd' | 'l' | 'c' | 'b' | 'p' | 's') {
            continue;
        }

        // Parse 8 whitespace-separated columns before the filename:
        // perms links owner group size date1 date2 date3/tz name...
        let mut fields = Vec::with_capacity(8);
        let mut rest = line;
        for _ in 0..8 {
            rest = rest.trim_start();
            if rest.is_empty() {
                break;
            }
            match rest.find(char::is_whitespace) {
                Some(idx) => {
                    fields.push(&rest[..idx]);
                    rest = &rest[idx..];
                }
                None => {
                    fields.push(rest);
                    rest = "";
                    break;
                }
            }
        }
        if fields.len() < 8 {
            continue;
        }
        let raw_name = rest.trim_start();
        if raw_name.is_empty() {
            continue;
        }

        let perms = fields[0];
        let is_symlink = perms.starts_with('l');
        let (name_part, link_target) = if is_symlink {
            match raw_name.split_once(" -> ") {
                Some((n, tgt)) => (n.trim_end(), tgt.trim().to_string()),
                None => (raw_name, String::new()),
            }
        } else {
            (raw_name, String::new())
        };

        if name_part == "." || name_part == ".." || name_part.is_empty() {
            continue;
        }

        // `--full-time` has 9 fields before name (date, time, tz) -> fields[7] may be HH:MM:SS.nnn,
        // and rest starts with "+0000 filename". Detect ISO date + HH:MM:SS + tz offset safely:
        let (final_name, final_link, mtime) = if fields[5].len() == 10
            && fields[5].as_bytes().get(4) == Some(&b'-')
            && fields[6].contains(':')
            && (fields[7].starts_with('+') || fields[7].starts_with('-'))
        {
            let ts = chrono::NaiveDateTime::parse_from_str(
                &format!("{} {}", fields[5], fields[6].split('.').next().unwrap_or(fields[6])),
                "%Y-%m-%d %H:%M:%S",
            )
            .map(|dt| dt.and_utc().timestamp())
            .unwrap_or(0);
            (name_part.to_string(), link_target, ts)
        } else {
            (name_part.to_string(), link_target, 0)
        };

        // Re-check if `--full-time` shifted tz into fields[7] vs rest
        let is_dir = perms.starts_with('d');
        let size = fields[4].parse::<u64>().unwrap_or(0);
        let full_path = join_container_path(&base, &final_name);
        entries.push(ContainerFileEntry {
            name: final_name,
            path: full_path,
            is_dir,
            is_symlink,
            link_target: final_link,
            size,
            mode: perms.to_string(),
            mtime,
        });
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    entries
}

/// Build an in-memory POSIX ustar tar archive containing a single regular file.
pub fn build_ustar_single_file(file_name: &str, data: &[u8]) -> Result<Vec<u8>, String> {
    let clean_name = file_name.trim_matches('/');
    if clean_name.is_empty() || clean_name.contains('/') {
        return Err("无效的文件名".to_string());
    }
    let name_bytes = clean_name.as_bytes();
    if name_bytes.len() > 100 {
        return Err("文件名长度超过 100 字节限制".to_string());
    }

    let mut header = [0u8; 512];
    header[..name_bytes.len()].copy_from_slice(name_bytes);
    // mode: 0000644
    header[100..108].copy_from_slice(b"0000644\0");
    // uid & gid: 0000000
    header[108..116].copy_from_slice(b"0000000\0");
    header[116..124].copy_from_slice(b"0000000\0");
    // size in octal (11 digits + NUL)
    let size_str = format!("{:011o}\0", data.len());
    header[124..136].copy_from_slice(size_str.as_bytes());
    // mtime
    let now = chrono::Utc::now().timestamp().max(0) as u64;
    let mtime_str = format!("{:011o}\0", now);
    header[136..148].copy_from_slice(mtime_str.as_bytes());
    // checksum placeholder (8 spaces)
    header[148..156].copy_from_slice(b"        ");
    // typeflag: '0' (regular file)
    header[156] = b'0';
    // magic + version: "ustar\0" + "00"
    header[257..263].copy_from_slice(b"ustar\0");
    header[263..265].copy_from_slice(b"00");

    let cksum: u32 = header.iter().map(|&b| b as u32).sum();
    let cksum_str = format!("{:06o}\0 ", cksum);
    header[148..156].copy_from_slice(cksum_str.as_bytes());

    let padded_data_len = ((data.len() + 511) / 512) * 512;
    let mut out = Vec::with_capacity(512 + padded_data_len + 1024);
    out.extend_from_slice(&header);
    out.extend_from_slice(data);
    out.resize(512 + padded_data_len + 1024, 0);
    Ok(out)
}

/// Extract the first regular file payload from a POSIX tar stream.
pub fn extract_first_ustar_file(tar_bytes: &[u8]) -> Result<Vec<u8>, String> {
    let mut offset = 0usize;
    while offset + 512 <= tar_bytes.len() {
        let header = &tar_bytes[offset..offset + 512];
        if header.iter().all(|&b| b == 0) {
            break;
        }
        let typeflag = header[156];
        let size_raw = std::str::from_utf8(&header[124..136])
            .unwrap_or("")
            .trim_matches(|c: char| c == '\0' || c == ' ');
        let file_size = usize::from_str_radix(size_raw, 8).unwrap_or(0);
        let data_start = offset + 512;
        let data_end = data_start.saturating_add(file_size);

        if typeflag == b'0' || typeflag == 0 {
            if data_end > tar_bytes.len() {
                return Err("容器 tar 数据不完整".to_string());
            }
            return Ok(tar_bytes[data_start..data_end].to_vec());
        }

        let blocks = (file_size + 511) / 512;
        offset = data_start + blocks * 512;
    }
    Err("未在容器响应中找到目标文件内容（可能是目录或符号链接）".to_string())
}
