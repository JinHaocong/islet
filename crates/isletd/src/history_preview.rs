//! 用户主动预览时才读取文件尾部。正文不进入状态推送或目录缓存。
use std::io::{self, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use islet_core::claude::is_chat_id;

use islet_core::protocol::Reply;
use serde_json::Value;

use super::{LARGE_PART, latest_file, open_record};

#[derive(Default)]
struct Turn {
    id: Option<String>,
    folder: Option<PathBuf>,
    question: String,
    answer: String,
    file: Option<String>,
}

fn excerpt(text: &str, max: usize) -> String {
    // 速览中的代码可以直接复制。制表符可能是 Python 或 Makefile 必需的缩进。
    let mut chars = text.trim().chars().filter(|c| !c.is_control() || matches!(c, '\n' | '\t'));
    let mut short: String = chars.by_ref().take(max).collect();
    if chars.next().is_some() {
        short.push('…');
    }
    short
}

/// 只读取展示给用户的文本块。忽略工具结果、推理过程、图片、系统注入和子任务。
fn visible_text(content: &Value) -> String {
    let Some(blocks) = content.as_array() else {
        return content.as_str().unwrap_or_default().to_string();
    };
    blocks
        .iter()
        .filter(|b| b["type"] == "text")
        .filter_map(|b| b["text"].as_str())
        .collect::<Vec<_>>()
        .join("\n")
}

fn file_label(line: &Value) -> Option<String> {
    let blocks = line["message"]["content"].as_array()?;
    blocks.iter().rev().find_map(|block| {
        if block["type"] != "tool_use"
            || !matches!(block["name"].as_str()?, "Read" | "Edit" | "Write" | "MultiEdit")
        {
            return None;
        }
        let path = Path::new(block["input"]["file_path"].as_str()?);
        let short = line["cwd"].as_str().and_then(|cwd| path.strip_prefix(cwd).ok()).unwrap_or(path);
        let label = if short.is_absolute() { short.file_name()?.to_str()? } else { short.to_str()? };
        Some(excerpt(label, 120))
    })
}

// 附件是由 Islet 按行追加到提问末尾的。保留正文中的代码示例、空行和缩进。
fn original(text: &str) -> &str {
    let mut prompt = text;
    while let Some((before, tail)) =
        prompt.rsplit_once('\n').or_else(|| (!prompt.is_empty()).then_some(("", prompt)))
    {
        let Some(path) = tail.strip_prefix("@\"").and_then(|s| s.strip_suffix('"')) else { break };
        if path.contains('"') || !(path.starts_with("./") || path.contains("/run/images-")) {
            break;
        }
        prompt = before;
    }
    prompt
}

fn last_turn(bytes: &[u8], chat: &str, wanted: Option<&str>) -> Turn {
    let mut turn = Turn::default();
    for data in bytes.rsplit(|b| *b == b'\n') {
        let Ok(line) = serde_json::from_slice::<Value>(data) else { continue };
        if line["isSidechain"] == true
            || line["isMeta"] == true
            || line["isCompactSummary"] == true
            || line["sessionId"].as_str().is_some_and(|id| id != chat)
        {
            continue;
        }
        let role = &line["message"]["role"];
        let content = &line["message"]["content"];
        if line["type"] == "assistant" && role == "assistant" && wanted.is_none() {
            if turn.answer.is_empty() {
                turn.answer = excerpt(&visible_text(content), 440);
            }
            if turn.file.is_none() {
                turn.file = file_label(&line);
            }
        } else if line["type"] == "user" && role == "user" {
            if content.as_array().is_some_and(|blocks| blocks.iter().any(|b| b["type"] == "tool_result")) {
                continue;
            }
            let id = line["uuid"].as_str().filter(|id| is_chat_id(id));
            if wanted.is_some() && wanted != id {
                continue;
            }
            let text = visible_text(content);
            if [
                "<system-reminder>",
                "<task-notification>",
                "<local-command-",
                "<command-message>",
                "<command-name>",
            ]
            .iter()
            .any(|prefix| text.trim_start().starts_with(prefix))
            {
                continue;
            }
            turn.question = original(&text).to_owned();
            turn.folder = line["cwd"].as_str().map(PathBuf::from).filter(|p| p.is_absolute());
            if !turn.question.trim().is_empty() && turn.folder.is_some() {
                turn.id = id.map(str::to_owned);
            }
            break;
        }
    }
    turn
}

fn load(projects: &Path, chat: &str, wanted: Option<&str>) -> io::Result<Turn> {
    let (path, _) = latest_file(projects, chat).ok_or(io::ErrorKind::NotFound)?;
    let mut file = open_record(&path)?;
    let info = file.metadata()?;
    let start = info.len().saturating_sub(LARGE_PART);
    file.seek(SeekFrom::Start(start))?;
    let mut bytes = Vec::new();
    file.take(LARGE_PART).read_to_end(&mut bytes)?;
    Ok(last_turn(&bytes, chat, wanted))
}

pub fn preview(projects: &Path, chat: &str) -> Reply {
    match load(projects, chat, None) {
        Ok(Turn { id, question, answer, file, .. }) => Reply::ChatPreview {
            chat: chat.into(),
            turn: id,
            question: excerpt(&question, 240),
            answer,
            file,
        },
        Err(_) => Reply::Failed { reason: "preview".into() },
    }
}

/// 速览后可能又有新消息。只取选中的那轮，重写或移走的记录不以其他提问替代。
pub fn reuse(projects: &Path, chat: &str, turn: &str) -> Reply {
    if is_chat_id(turn)
        && let Ok(Turn { id: Some(_), folder: Some(folder), question, .. }) = load(projects, chat, Some(turn))
    {
        return Reply::PromptDraft { prompt: question, folder };
    }
    Reply::Failed { reason: "preview".into() }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ignores_private_blocks_and_tracks_the_latest_round() {
        let json = r#"{"type":"assistant","message":{"role":"assistant","content":"previous"}}
{"type":"user","message":{"role":"user","content":[{"type":"text","text":"请检查\n@\"/tmp/run/images-id/1.png\""},{"type":"image","data":"ignore"}]}}
{"type":"assistant","cwd":"/demo","message":{"role":"assistant","content":[{"type":"thinking","text":"ignore"},{"type":"tool_use","name":"Read","input":{"file_path":"/demo/app.ts"}}]}}
{"type":"user","message":{"role":"user","content":[{"type":"tool_result","content":"ignore"}]}}
{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"输出"},{"type":"text","text":"通过"}]}}
{"type":"assistant","isSidechain":true,"message":{"role":"assistant","content":"ignore"}}
{"type":"user","isMeta":true,"message":{"role":"user","content":"ignore"}}
{"type":"user","sessionId":"other","message":{"role":"user","content":"ignore"}}
{"type":"user""#;
        let t = last_turn(json.as_bytes(), "id", None);
        assert_eq!(
            (t.question.as_str(), t.answer.as_str(), t.file.as_deref()),
            ("请检查", "输出\n通过", Some("app.ts"))
        );
    }
    #[test]
    fn never_pairs_a_new_prompt_with_an_old_answer() {
        let t = last_turn(
            br#"{"type":"assistant","message":{"role":"assistant","content":"old"}}
{"type":"user","message":{"role":"user","content":"new"}}"#,
            "id",
            None,
        );
        assert_eq!(t.question, "new");
        assert!(t.answer.is_empty());
        assert_eq!(excerpt("春风十里", 3), "春风十…");
    }
}
