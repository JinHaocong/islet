//! 查询 Apple 芯片 Mac 的稳定版历史。只统计高于当前内核的不同版本。

use std::collections::BTreeSet;
use std::io;

use islet_core::protocol::{EgressAddress, Reply};
use serde::Deserialize;

use crate::downloads::Downloads;

const CURRENT: &str = include_str!("../../../chromium/version");
const MAX_PAGES: usize = 32;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Page {
    versions: Vec<Entry>,
    #[serde(default)]
    next_page_token: String,
}

#[derive(Deserialize)]
struct Entry {
    version: String,
}

fn parts(text: &str) -> io::Result<[u32; 4]> {
    let mut fields = text.split('.');
    let mut version = [0; 4];
    for part in &mut version {
        let field = fields.next().ok_or(io::ErrorKind::InvalidData)?;
        if !field.bytes().all(|b| b.is_ascii_digit()) {
            return Err(io::ErrorKind::InvalidData.into());
        }
        *part = field.parse().map_err(|_| io::ErrorKind::InvalidData)?;
    }
    if fields.next().is_some() { Err(io::ErrorKind::InvalidData.into()) } else { Ok(version) }
}

fn history(downloads: Downloads<'_>, current: &str) -> io::Result<(String, usize)> {
    let current = parts(current)?;
    let mut versions = BTreeSet::new();
    let mut tokens = BTreeSet::new();
    let mut token = String::new();
    // 不能假定服务端按版本排序。后续页有错时，前面的部分结果也不能用来判断已是最新。
    for _ in 0..MAX_PAGES {
        let page: Page = serde_json::from_slice(&downloads.browser_history(&token)?)?;
        if page.versions.is_empty() {
            return Err(io::ErrorKind::InvalidData.into());
        }
        for entry in page.versions {
            versions.insert(parts(&entry.version)?);
        }
        token = page.next_page_token;
        if token.is_empty() {
            let [major, minor, build, patch] = versions.last().ok_or(io::ErrorKind::InvalidData)?;
            let behind = versions.iter().filter(|&&version| version > current).count();
            return Ok((format!("{major}.{minor}.{build}.{patch}"), behind));
        }
        if !tokens.insert(token.clone()) {
            break;
        }
    }
    Err(io::ErrorKind::InvalidData.into())
}

pub fn versions(egress: &EgressAddress, check: bool) -> Reply {
    let current = CURRENT.trim().to_owned();
    if !check {
        return Reply::BrowserVersions { current, latest: None, behind: None };
    }
    match history(Downloads { egress }, &current) {
        Ok((latest, behind)) => {
            Reply::BrowserVersions { current, latest: Some(latest), behind: Some(behind) }
        }
        Err(_) => Reply::Failed { reason: "download".into() },
    }
}
