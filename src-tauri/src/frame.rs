//! omp RPC transport: per-line frame heads and strict v2 `rpc_chunk` reassembly.

use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Deserialize;
use serde_json::value::RawValue;
use std::borrow::Cow;

/// Default `maxReassembledFrameBytes` advertised by omp's `ready` frame.
pub const MAX_REASSEMBLED: usize = 64 * 1024 * 1024;

/// The few fields the host routes on.
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Head {
    #[serde(rename = "type", default)]
    pub kind: String,
    pub id: Option<String>,
    pub method: Option<String>,
    pub target_id: Option<String>,
    pub status_key: Option<String>,
    pub status_text: Option<String>,
    pub widget_key: Option<String>,
    pub widget_lines: Option<Vec<String>>,
    pub is_terminal: Option<bool>,
}

/// Only descend through omp's message envelopes. In particular, `details`, tool arguments and
/// user text are opaque, even when they contain something that looks exactly like a message.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Envelope<'a> {
    #[serde(borrow, rename = "type")]
    kind: Option<&'a RawValue>,
    custom_type: Option<&'a RawValue>,
    tool_name: Option<&'a RawValue>,
    content: Option<&'a RawValue>,
    provider_payload: Option<&'a RawValue>,
    data: Option<&'a RawValue>,
    entries: Option<&'a RawValue>,
    message: Option<&'a RawValue>,
    messages: Option<&'a RawValue>,
    assistant_message_event: Option<&'a RawValue>,
    partial: Option<&'a RawValue>,
    tool_results: Option<&'a RawValue>,
    result: Option<&'a RawValue>,
    partial_result: Option<&'a RawValue>,
}

/// Replace just the borrowed JSON values, without decoding document text or rebuilding history.
/// omp keeps the originals for future turns; the webview needs the IDs and delivery details only.
pub(crate) fn for_webview(json: &str) -> serde_json::Result<Cow<'_, str>> {
    let candidate = |s: &str| {
        s.contains(r#""ompi-document""#) || s.contains(r#""providerPayload""#)
            || (s.contains(r#""read_attachment""#) && s.contains(r#""toolName""#))
    };
    if !candidate(json) {
        return Ok(Cow::Borrowed(json));
    }
    let mut pending = vec![(json, false)];
    let mut edits = Vec::new();
    while let Some((text, read_result)) = pending.pop() {
        if text.starts_with('[') {
            let items: Vec<&RawValue> = serde_json::from_str(text)?;
            pending.extend(items.into_iter().map(RawValue::get).filter(|s| candidate(s)).map(|s| (s, false)));
            continue;
        }
        if !text.starts_with('{') {
            continue;
        }
        let e: Envelope = serde_json::from_str(text)?;
        let read = e.tool_name.map(RawValue::get) == Some(r#""read_attachment""#);
        if read_result || read || e.custom_type.map(RawValue::get) == Some(r#""ompi-document""#) {
            if let Some(body) = e.content {
                edits.push((body.get(), "[]"));
            }
        }
        // Provider replay data can repeat an input without its original customType or toolName.
        if let Some(payload) = e.provider_payload {
            edits.push((payload.get(), "null"));
        }
        if read {
            for result in [e.result, e.partial_result].into_iter().flatten() {
                pending.push((result.get(), true));
            }
        }
        let data = e.data.filter(|_| e.kind.map(RawValue::get) == Some(r#""response""#));
        for child in [data, e.entries, e.message, e.messages, e.tool_results, e.assistant_message_event, e.partial].into_iter().flatten() {
            pending.push((child.get(), false));
        }
    }
    if edits.is_empty() {
        return Ok(Cow::Borrowed(json));
    }
    edits.sort_unstable_by_key(|(value, _)| value.as_ptr());
    let size = edits.iter().fold(json.len(), |n, (value, replacement)| n - value.len() + replacement.len());
    let mut out = String::with_capacity(size);
    let mut from = 0;
    for (value, replacement) in edits {
        let start = value.as_ptr() as usize - json.as_ptr() as usize;
        out.push_str(&json[from..start]);
        out.push_str(replacement);
        from = start + value.len();
    }
    out.push_str(&json[from..]);
    Ok(Cow::Owned(out))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Chunk {
    chunk_id: String,
    index: usize,
    count: usize,
    byte_length: usize,
    data: String,
}

struct Partial {
    chunk_id: String,
    count: usize,
    byte_length: usize,
    next: usize,
    buf: Vec<u8>,
}

pub enum Step {
    Pending,
    Frame(Box<RawValue>),
}

pub struct Reassembler {
    max: usize,
    cur: Option<Partial>,
}

impl Reassembler {
    pub fn new(max: usize) -> Self {
        Self { max, cur: None }
    }

    /// An ordinary frame arrived. Errors if it interrupted a chunk sequence.
    pub fn interrupt(&mut self) -> Result<(), String> {
        match self.cur.take() {
            Some(p) => Err(format!("chunk sequence {} interrupted by an ordinary frame", p.chunk_id)),
            None => Ok(()),
        }
    }

    /// Feed one `rpc_chunk` line. Any violation drops the sequence.
    pub fn push(&mut self, line: &[u8]) -> Result<Step, String> {
        let res = self.push_inner(line);
        if res.is_err() {
            self.cur = None;
        }
        res
    }

    fn push_inner(&mut self, line: &[u8]) -> Result<Step, String> {
        let c: Chunk = serde_json::from_slice(line).map_err(|e| format!("bad rpc_chunk: {e}"))?;
        if c.chunk_id.is_empty() {
            return Err("rpc_chunk has an empty chunkId".into());
        }
        let p = match self.cur.as_mut() {
            None => {
                if c.index != 0 {
                    return Err(format!("chunk sequence {} starts at index {}", c.chunk_id, c.index));
                }
                if c.count == 0 || c.byte_length > self.max {
                    return Err(format!("chunk sequence {} has invalid count or byteLength", c.chunk_id));
                }
                self.cur.insert(Partial {
                    chunk_id: c.chunk_id.clone(),
                    count: c.count,
                    byte_length: c.byte_length,
                    next: 0,
                    buf: Vec::with_capacity(c.byte_length),
                })
            }
            Some(p) => p,
        };
        if c.chunk_id != p.chunk_id || c.count != p.count || c.byte_length != p.byte_length {
            return Err(format!("chunk sequence {} changed chunkId, count or byteLength", p.chunk_id));
        }
        if c.index != p.next {
            return Err(format!("chunk sequence {} expected index {}, got {}", p.chunk_id, p.next, c.index));
        }
        STANDARD
            .decode_vec(c.data.as_bytes(), &mut p.buf)
            .map_err(|e| format!("chunk sequence {}: bad base64: {e}", p.chunk_id))?;
        if p.buf.len() > p.byte_length {
            return Err(format!("chunk sequence {} exceeds its byteLength", p.chunk_id));
        }
        p.next += 1;
        if p.next < p.count {
            return Ok(Step::Pending);
        }
        let p = self.cur.take().expect("partial present");
        if p.buf.len() != p.byte_length {
            return Err(format!("chunk sequence {} is {} bytes, expected {}", p.chunk_id, p.buf.len(), p.byte_length));
        }
        let text = String::from_utf8(p.buf).map_err(|_| format!("chunk sequence {} is not UTF-8", p.chunk_id))?;
        if !text.trim_start().starts_with('{') {
            return Err(format!("chunk sequence {} is not a JSON object", p.chunk_id));
        }
        let raw = RawValue::from_string(text).map_err(|e| format!("chunk sequence {} is not JSON: {e}", p.chunk_id))?;
        Ok(Step::Frame(raw))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chunks(id: &str, payload: &[u8], parts: usize) -> Vec<String> {
        let size = payload.len().div_ceil(parts);
        payload
            .chunks(size)
            .enumerate()
            .map(|(i, part)| {
                serde_json::json!({
                    "type": "rpc_chunk", "chunkId": id, "index": i, "count": parts,
                    "byteLength": payload.len(), "data": STANDARD.encode(part),
                })
                .to_string()
            })
            .collect()
    }

    fn feed(r: &mut Reassembler, lines: &[String]) -> Result<Option<String>, String> {
        let mut out = None;
        for l in lines {
            if let Step::Frame(raw) = r.push(l.as_bytes())? {
                out = Some(raw.get().to_string());
            }
        }
        Ok(out)
    }

    #[test]
    fn webview_keeps_metadata_not_document_or_provider_echoes() {
        use serde_json::json;
        let details = json!({"id":"snapshot","files":[{"status":"Full","path":"x"}]});
        let doc = json!({"role":"custom","content":[{"type":"text","text":"secret\n\"body\""}],"customType":"ompi-document","display":false,"details":details});
        let user = json!({"role":"user","content":"{\"customType\":\"ompi-document\",\"content\":\"literal\"}"});
        let assistant = json!({"role":"assistant","content":"answer","providerPayload":{"items":["secret"]},"responseId":"r"});
        let tool = json!({"role":"toolResult","toolName":"read_attachment","toolCallId":"c","content":[{"text":"secret"}],"details":details});
        let other = json!({"role":"toolResult","toolName":"read","content":"keep","details":user});
        let project = |frame: serde_json::Value| -> serde_json::Value {
            let text = frame.to_string();
            let clean = for_webview(&text).unwrap();
            assert!(!clean.contains("secret"));
            serde_json::from_str(&clean).unwrap()
        };
        for kind in ["message_start", "message_end"] {
            let f = project(json!({"type":kind,"message":doc,"messageId":"m"}));
            assert_eq!(f["message"]["details"], details);
            assert_eq!(f["message"]["content"], json!([]));
            assert_eq!(f["messageId"], "m");
        }
        let agent = project(json!({"type":"agent_end","messages":[user,doc,assistant,tool,other]}));
        assert_eq!(agent["messages"][0], user);
        assert_eq!(agent["messages"][2]["content"], "answer");
        assert_eq!(agent["messages"][2]["responseId"], "r");
        assert_eq!(agent["messages"][3]["toolCallId"], "c");
        assert_eq!(agent["messages"][4], other);
        let turn = project(json!({"type":"turn_end","message":assistant,"toolResults":[tool]}));
        assert_eq!(turn["toolResults"][0]["details"], details);
        for (kind, field) in [("tool_execution_update", "partialResult"), ("tool_execution_end", "result")] {
            let f = project(json!({"type":kind,"toolName":"read_attachment",field:{"content":"secret","details":details}}));
            assert_eq!(f[field], json!({"content":[],"details":details}));
        }
        let entries = project(json!({"type":"response","id":"h","command":"get_entries","data":{"entries":[doc,{"message":tool},{"message":assistant}],"leafId":"l"}}));
        assert_eq!(entries["data"]["entries"][0]["details"], details);
        assert_eq!(entries["data"]["leafId"], "l");
    }

    #[test]
    fn ordinary_frames_stay_borrowed_and_verbatim() {
        for s in [
            r#"{"type":"message_update","assistantMessageEvent":{"delta":"hello"}}"#,
            r#"{"type":"message_end","message":{"role":"user","content":"ompi-document"}}"#,
            r#"{"type":"custom_message","customType":"other","content":"read_attachment","details":{"providerPayload":"mine"}}"#,
        ] {
            assert!(matches!(for_webview(s).unwrap(), Cow::Borrowed(raw) if raw == s));
        }
    }

    #[test]
    fn reassembles_in_order() {
        let payload = br#"{"type":"response","id":"m","data":{"models":[1,2,3]}}"#;
        let mut r = Reassembler::new(MAX_REASSEMBLED);
        assert_eq!(feed(&mut r, &chunks("c1", payload, 3)).unwrap().unwrap().as_bytes(), payload);
        assert!(r.interrupt().is_ok(), "sequence must be finished");
    }

    #[test]
    fn rejects_gap() {
        let mut lines = chunks("c1", br#"{"a":"0123456789"}"#, 3);
        lines.remove(1);
        assert!(feed(&mut Reassembler::new(MAX_REASSEMBLED), &lines).is_err());
    }

    #[test]
    fn rejects_changed_fields() {
        let mut lines = chunks("c1", br#"{"a":"0123456789"}"#, 2);
        lines[1] = lines[1].replace("\"c1\"", "\"c2\"");
        assert!(feed(&mut Reassembler::new(MAX_REASSEMBLED), &lines).is_err());
    }

    #[test]
    fn rejects_interruption() {
        let lines = chunks("c1", br#"{"a":"0123456789"}"#, 2);
        let mut r = Reassembler::new(MAX_REASSEMBLED);
        assert!(matches!(r.push(lines[0].as_bytes()), Ok(Step::Pending)));
        assert!(r.interrupt().is_err());
        assert!(r.push(lines[1].as_bytes()).is_err(), "tail of an interrupted sequence is rejected");
    }

    #[test]
    fn rejects_oversize_and_bad_payloads() {
        assert!(feed(&mut Reassembler::new(8), &chunks("c1", br#"{"a":"0123456789"}"#, 2)).is_err());
        assert!(feed(&mut Reassembler::new(MAX_REASSEMBLED), &chunks("c1", &[0x7b, 0xff, 0xfe, 0x7d], 2)).is_err());
        assert!(feed(&mut Reassembler::new(MAX_REASSEMBLED), &chunks("c1", b"[1,2,3]", 1)).is_err());
        assert!(feed(&mut Reassembler::new(MAX_REASSEMBLED), &chunks("", br#"{"a":1}"#, 1)).is_err());
    }

    #[test]
    fn recovers_after_error() {
        let mut r = Reassembler::new(MAX_REASSEMBLED);
        let mut bad = chunks("c1", br#"{"a":"0123456789"}"#, 2);
        bad[1] = bad[1].replace("\"index\":1", "\"index\":5");
        assert!(feed(&mut r, &bad).is_err());
        assert!(feed(&mut r, &chunks("c2", br#"{"b":2}"#, 1)).unwrap().is_some());
    }
}
