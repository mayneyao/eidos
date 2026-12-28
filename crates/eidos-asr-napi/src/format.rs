#![forbid(unsafe_code)]

use serde::Serialize;
use tinyasr::Word;

/// Formats recognized words into natural text, respecting `Word::join`
/// (e.g. CJK characters joined without spaces, Latin words space-separated,
/// and `tinypar` paragraph breaks preserved cleanly).
pub fn join_words(words: &[Word]) -> String {
    let mut out = String::new();
    for word in words {
        if word.text.is_empty() {
            continue;
        }
        if !word.join && !out.is_empty() && !out.ends_with('\n') && !word.text.starts_with('\n') {
            out.push(' ');
        }
        out.push_str(&word.text);
    }
    out
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WordDto {
    pub text: String,
    pub start: f32,
    pub end: f32,
    pub join: bool,
}

impl From<&Word> for WordDto {
    fn from(w: &Word) -> Self {
        Self {
            text: w.text.clone(),
            start: w.start,
            end: w.end,
            join: w.join,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SegmentDto {
    pub start: f32,
    pub end: f32,
    pub text: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscribeOutputDto {
    pub language: String,
    pub duration_sec: f32,
    pub text: String,
    pub segments: Vec<SegmentDto>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub words: Option<Vec<WordDto>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EouDto {
    pub at: f32,
    pub p: f32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum LiveEventDto {
    Commit {
        words: Vec<WordDto>,
    },
    Replace {
        words: Vec<WordDto>,
    },
    Partial {
        open: Vec<WordDto>,
        tail: Vec<WordDto>,
    },
    Eou {
        at: f32,
        p: f32,
    },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveStepOutputDto {
    pub events: Vec<LiveEventDto>,
    pub committed_text: String,
    pub open_text: String,
    pub tail_text: String,
    pub has_partial: bool,
    pub clear_partial: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub replaced_text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub eou: Option<EouDto>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LidResultDto {
    pub language: String,
    pub probability: f32,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn w(text: &str, join: bool) -> Word {
        Word {
            text: text.to_string(),
            start: 0.0,
            end: 0.1,
            join,
        }
    }

    #[test]
    fn joins_english_words_with_spaces() {
        let words = vec![w("Hello,", false), w("world!", false)];
        assert_eq!(join_words(&words), "Hello, world!");
    }

    #[test]
    fn joins_chinese_characters_without_spaces() {
        let words = vec![
            w("你", true),
            w("好", true),
            w("，", true),
            w("世", true),
            w("界", true),
        ];
        assert_eq!(join_words(&words), "你好，世界");
    }

    #[test]
    fn preserves_paragraph_breaks_without_leading_spaces() {
        let words = vec![
            w("First.", false),
            w("\n\nSecond", false),
            w("line.", false),
        ];
        assert_eq!(join_words(&words), "First.\n\nSecond line.");
    }
}
