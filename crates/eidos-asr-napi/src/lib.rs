#![deny(unsafe_code)]

mod audio;
mod format;

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, mpsc};
use std::thread;
use std::time::Instant;

use napi::bindgen_prelude::{AsyncTask, Float32Array};
use napi::{Env, Error, Result, Status, Task};
use napi_derive::napi;

use crate::format::{
    EouDto, LidResultDto, LiveEventDto, LiveStepOutputDto, SegmentDto, TranscribeOutputDto,
    WordDto, join_words,
};

fn default_threads() -> usize {
    std::thread::available_parallelism()
        .map(|n| n.get().clamp(1, 4))
        .unwrap_or(2)
}

fn as_napi_err(msg: impl Into<String>) -> Error {
    Error::new(Status::GenericFailure, msg.into())
}

#[napi]
pub fn tinyasr_version() -> u32 {
    tinyasr::version()
}

#[napi]
pub struct NativeAsrModel {
    models: Arc<tinyasr::Models>,
}

#[napi]
impl NativeAsrModel {
    #[napi(factory)]
    pub fn load(
        asr_path: String,
        vad_path: String,
        para_path: Option<String>,
        threads: Option<u32>,
    ) -> Result<Self> {
        let mut models = tinyasr::Models::load_file(&asr_path, &vad_path).map_err(as_napi_err)?;
        if let Some(para) = para_path.filter(|p| !p.trim().is_empty()) {
            models
                .set_para_file(Some(Path::new(&para)))
                .map_err(as_napi_err)?;
        }
        let thread_count = threads
            .map(|t| (t as usize).max(1))
            .unwrap_or_else(default_threads);
        models.set_threads(thread_count);
        Ok(Self {
            models: Arc::new(models),
        })
    }

    #[napi]
    pub fn langs(&self) -> Vec<String> {
        self.models
            .langs()
            .into_iter()
            .map(ToOwned::to_owned)
            .collect()
    }

    #[napi]
    pub fn chunk_ms(&self) -> u32 {
        self.models.chunk_ms()
    }

    #[napi]
    pub fn transcribe_file(
        &self,
        audio_path: String,
        lang: String,
        beam: Option<u32>,
        context_phrases: Option<Vec<String>>,
        include_words: Option<bool>,
    ) -> AsyncTask<TranscribeFileTask> {
        AsyncTask::new(TranscribeFileTask {
            models: Arc::clone(&self.models),
            audio_path: PathBuf::from(audio_path),
            lang,
            beam: beam
                .filter(|&b| b > 0)
                .map(|b| b as usize)
                .unwrap_or(tinyasr::DEFAULT_BEAM),
            context_phrases: context_phrases.unwrap_or_default(),
            include_words: include_words.unwrap_or(false),
        })
    }

    #[napi]
    pub fn create_live_session(
        &self,
        lang: String,
        beam: Option<u32>,
        low_cpu: Option<bool>,
        context_phrases: Option<Vec<String>>,
    ) -> Result<NativeLiveSession> {
        NativeLiveSession::spawn(
            Arc::clone(&self.models),
            lang,
            beam.filter(|&b| b > 0)
                .map(|b| b as usize)
                .unwrap_or(tinyasr::DEFAULT_BEAM),
            low_cpu.unwrap_or(false),
            context_phrases.unwrap_or_default(),
        )
    }
}

pub struct TranscribeFileTask {
    models: Arc<tinyasr::Models>,
    audio_path: PathBuf,
    lang: String,
    beam: usize,
    context_phrases: Vec<String>,
    include_words: bool,
}

#[napi]
impl Task for TranscribeFileTask {
    type Output = String;
    type JsValue = String;

    fn compute(&mut self) -> Result<Self::Output> {
        let mut tx = tinyasr::Transcription::new(&self.models, &self.lang, self.beam)
            .map_err(as_napi_err)?;
        let canonical_lang = tx.lang().to_string();

        let phrases: Vec<&str> = self
            .context_phrases
            .iter()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .collect();
        if !phrases.is_empty() {
            tx.set_context_phrases(&phrases, tinyasr::DEFAULT_CONTEXT_SCORE);
        }

        let mut all_words: Vec<tinyasr::Word> = Vec::new();
        let mut segments: Vec<SegmentDto> = Vec::new();

        let mut drain_ready = |transcription: &mut tinyasr::Transcription<'_>| {
            for piece in transcription.by_ref() {
                if piece.is_empty() {
                    continue;
                }
                let start = piece.first().map(|w| w.start).unwrap_or(0.0);
                let end = piece.last().map(|w| w.end).unwrap_or(start);
                let text = join_words(&piece);
                if !text.trim().is_empty() {
                    segments.push(SegmentDto { start, end, text });
                }
                all_words.extend(piece);
            }
        };

        let duration_sec = audio::decode_audio_chunks(&self.audio_path, None, |chunk| {
            tx.push(chunk);
            drain_ready(&mut tx);
        })
        .map_err(as_napi_err)?;

        tx.finish();
        drain_ready(&mut tx);

        let full_text = join_words(&all_words);
        let output = TranscribeOutputDto {
            language: canonical_lang,
            duration_sec,
            text: full_text,
            segments,
            words: if self.include_words {
                Some(all_words.iter().map(WordDto::from).collect())
            } else {
                None
            },
        };
        serde_json::to_string(&output).map_err(|e| as_napi_err(e.to_string()))
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

enum LiveCommand {
    Push(Vec<f32>, mpsc::Sender<std::result::Result<String, String>>),
    Finish(mpsc::Sender<std::result::Result<String, String>>),
    Close,
}

fn serialize_live_events(events: Vec<tinyasr::Event>) -> std::result::Result<String, String> {
    let mut dto_events = Vec::with_capacity(events.len());
    let mut committed_words: Vec<tinyasr::Word> = Vec::new();
    let mut open_words: Vec<tinyasr::Word> = Vec::new();
    let mut tail_words: Vec<tinyasr::Word> = Vec::new();
    let mut has_partial = false;
    let mut clear_partial = false;
    let mut replaced_text: Option<String> = None;
    let mut eou: Option<EouDto> = None;

    for event in events {
        match event {
            tinyasr::Event::Commit(words) => {
                dto_events.push(LiveEventDto::Commit {
                    words: words.iter().map(WordDto::from).collect(),
                });
                committed_words.extend(words);
                open_words.clear();
                tail_words.clear();
                has_partial = false;
                clear_partial = true;
            }
            tinyasr::Event::Replace(words) => {
                replaced_text = Some(join_words(&words));
                dto_events.push(LiveEventDto::Replace {
                    words: words.iter().map(WordDto::from).collect(),
                });
                open_words.clear();
                tail_words.clear();
                has_partial = false;
                clear_partial = true;
            }
            tinyasr::Event::Partial { open, tail } => {
                dto_events.push(LiveEventDto::Partial {
                    open: open.iter().map(WordDto::from).collect(),
                    tail: tail.iter().map(WordDto::from).collect(),
                });
                open_words = open;
                tail_words = tail;
                has_partial = true;
                clear_partial = false;
            }
            tinyasr::Event::Eou { at, p } => {
                dto_events.push(LiveEventDto::Eou { at, p });
                eou = Some(EouDto { at, p });
            }
        }
    }

    let output = LiveStepOutputDto {
        events: dto_events,
        committed_text: join_words(&committed_words),
        open_text: join_words(&open_words),
        tail_text: join_words(&tail_words),
        has_partial,
        clear_partial,
        replaced_text,
        eou,
    };
    serde_json::to_string(&output).map_err(|e| e.to_string())
}

#[napi]
pub struct NativeLiveSession {
    lang: String,
    tx: Mutex<Option<mpsc::Sender<LiveCommand>>>,
}

impl NativeLiveSession {
    fn spawn(
        models: Arc<tinyasr::Models>,
        lang: String,
        beam: usize,
        low_cpu: bool,
        context_phrases: Vec<String>,
    ) -> Result<Self> {
        let (cmd_tx, cmd_rx) = mpsc::channel::<LiveCommand>();
        let (init_tx, init_rx) = mpsc::channel::<std::result::Result<String, String>>();

        thread::Builder::new()
            .name("eidos-asr-live".to_string())
            .spawn(move || {
                let start = Instant::now();
                let options = tinyasr::Options {
                    clock: Some(Box::new(move || start.elapsed().as_secs_f64())),
                    beam,
                    low_cpu,
                    ..tinyasr::Options::default()
                };
                let mut session = match tinyasr::Session::new(&models, &lang, options) {
                    Ok(s) => s,
                    Err(err) => {
                        let _ = init_tx.send(Err(err));
                        return;
                    }
                };
                let phrases: Vec<&str> = context_phrases
                    .iter()
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                    .collect();
                if !phrases.is_empty() {
                    session.set_context_phrases(&phrases, tinyasr::DEFAULT_CONTEXT_SCORE);
                }
                let canonical = session.lang().to_string();
                let _ = init_tx.send(Ok(canonical));

                while let Ok(cmd) = cmd_rx.recv() {
                    match cmd {
                        LiveCommand::Push(pcm, reply) => {
                            let res = serialize_live_events(session.push(&pcm));
                            let _ = reply.send(res);
                        }
                        LiveCommand::Finish(reply) => {
                            let res = serialize_live_events(session.finish());
                            let _ = reply.send(res);
                            break;
                        }
                        LiveCommand::Close => break,
                    }
                }
            })
            .map_err(|e| as_napi_err(format!("Failed to spawn ASR session thread: {e}")))?;

        let canonical_lang = init_rx
            .recv()
            .map_err(|_| as_napi_err("ASR session thread exited during initialization"))?
            .map_err(as_napi_err)?;

        Ok(Self {
            lang: canonical_lang,
            tx: Mutex::new(Some(cmd_tx)),
        })
    }
}

#[napi]
impl NativeLiveSession {
    #[napi]
    pub fn lang(&self) -> String {
        self.lang.clone()
    }

    #[napi]
    pub fn push(&self, pcm: Float32Array) -> Result<AsyncTask<LiveStepTask>> {
        let sender = self
            .tx
            .lock()
            .map_err(|_| as_napi_err("ASR session lock poisoned"))?
            .clone()
            .ok_or_else(|| as_napi_err("ASR live session is closed"))?;
        let samples = pcm.as_ref().to_vec();
        Ok(AsyncTask::new(LiveStepTask {
            sender,
            pcm: Some(samples),
        }))
    }

    #[napi]
    pub fn finish(&self) -> Result<AsyncTask<LiveStepTask>> {
        let sender = self
            .tx
            .lock()
            .map_err(|_| as_napi_err("ASR session lock poisoned"))?
            .take()
            .ok_or_else(|| as_napi_err("ASR live session is closed"))?;
        Ok(AsyncTask::new(LiveStepTask { sender, pcm: None }))
    }

    #[napi]
    pub fn close(&self) {
        if let Ok(mut guard) = self.tx.lock()
            && let Some(sender) = guard.take()
        {
            let _ = sender.send(LiveCommand::Close);
        }
    }
}

impl Drop for NativeLiveSession {
    fn drop(&mut self) {
        self.close();
    }
}

pub struct LiveStepTask {
    sender: mpsc::Sender<LiveCommand>,
    pcm: Option<Vec<f32>>,
}

#[napi]
impl Task for LiveStepTask {
    type Output = String;
    type JsValue = String;

    fn compute(&mut self) -> Result<Self::Output> {
        let (reply_tx, reply_rx) = mpsc::channel();
        let cmd = match self.pcm.take() {
            Some(samples) => LiveCommand::Push(samples, reply_tx),
            None => LiveCommand::Finish(reply_tx),
        };
        self.sender
            .send(cmd)
            .map_err(|_| as_napi_err("ASR live session is closed"))?;
        reply_rx
            .recv()
            .map_err(|_| as_napi_err("ASR live session closed unexpectedly"))?
            .map_err(as_napi_err)
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

#[napi]
pub struct NativeLidModel {
    model: Arc<tinyasr::lid::Model>,
}

#[napi]
impl NativeLidModel {
    #[napi(factory)]
    pub fn load(lid_path: String, vad_path: Option<String>, threads: Option<u32>) -> Result<Self> {
        let mut model = tinyasr::lid::Model::from_file(&lid_path).map_err(as_napi_err)?;
        if let Some(vad) = vad_path.filter(|p| !p.trim().is_empty()) {
            let vad_bytes = std::fs::read(&vad)
                .map_err(|e| as_napi_err(format!("Failed to read VAD file: {e}")))?;
            model.set_vad(&vad_bytes).map_err(as_napi_err)?;
        }
        let thread_count = threads
            .map(|t| (t as usize).max(1))
            .unwrap_or_else(default_threads);
        model.set_threads(thread_count);
        Ok(Self {
            model: Arc::new(model),
        })
    }

    #[napi]
    pub fn detect_file(
        &self,
        audio_path: String,
        candidates: Vec<String>,
    ) -> AsyncTask<DetectFileTask> {
        AsyncTask::new(DetectFileTask {
            model: Arc::clone(&self.model),
            audio_path: PathBuf::from(audio_path),
            candidates,
        })
    }

    #[napi]
    pub fn detect_pcm(&self, pcm: Float32Array, candidates: Vec<String>) -> Result<Option<String>> {
        let refs: Vec<&str> = candidates.iter().map(String::as_str).collect();
        match self.model.detect(pcm.as_ref(), &refs) {
            Some((language, probability)) => {
                let dto = LidResultDto {
                    language,
                    probability,
                };
                serde_json::to_string(&dto)
                    .map(Some)
                    .map_err(|e| as_napi_err(e.to_string()))
            }
            None => Ok(None),
        }
    }
}

pub struct DetectFileTask {
    model: Arc<tinyasr::lid::Model>,
    audio_path: PathBuf,
    candidates: Vec<String>,
}

#[napi]
impl Task for DetectFileTask {
    type Output = Option<String>;
    type JsValue = Option<String>;

    fn compute(&mut self) -> Result<Self::Output> {
        let pcm = audio::decode_audio_prefix(&self.audio_path, 30.0).map_err(as_napi_err)?;
        if pcm.is_empty() {
            return Ok(None);
        }
        let refs: Vec<&str> = self.candidates.iter().map(String::as_str).collect();
        match self.model.detect(&pcm, &refs) {
            Some((language, probability)) => {
                let dto = LidResultDto {
                    language,
                    probability,
                };
                serde_json::to_string(&dto)
                    .map(Some)
                    .map_err(|e| as_napi_err(e.to_string()))
            }
            None => Ok(None),
        }
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn word(text: &str, join: bool) -> tinyasr::Word {
        tinyasr::Word {
            text: text.to_string(),
            start: 0.0,
            end: 0.2,
            join,
        }
    }

    #[test]
    fn live_event_flags_prevent_partial_flicker() {
        let empty: serde_json::Value =
            serde_json::from_str(&serialize_live_events(vec![]).unwrap()).unwrap();
        assert_eq!(empty["hasPartial"], false);
        assert_eq!(empty["clearPartial"], false);

        let partial: serde_json::Value = serde_json::from_str(
            &serialize_live_events(vec![tinyasr::Event::Partial {
                open: vec![word("你", true)],
                tail: vec![word("好", true)],
            }])
            .unwrap(),
        )
        .unwrap();
        assert_eq!(partial["hasPartial"], true);
        assert_eq!(partial["clearPartial"], false);
        assert_eq!(partial["openText"], "你");
        assert_eq!(partial["tailText"], "好");

        let commit_only: serde_json::Value = serde_json::from_str(
            &serialize_live_events(vec![tinyasr::Event::Commit(vec![word("你好", true)])]).unwrap(),
        )
        .unwrap();
        assert_eq!(commit_only["hasPartial"], false);
        assert_eq!(commit_only["clearPartial"], true);
        assert_eq!(commit_only["committedText"], "你好");

        let commit_then_partial: serde_json::Value = serde_json::from_str(
            &serialize_live_events(vec![
                tinyasr::Event::Commit(vec![word("你好", true)]),
                tinyasr::Event::Partial {
                    open: vec![word("世", true)],
                    tail: vec![],
                },
            ])
            .unwrap(),
        )
        .unwrap();
        assert_eq!(commit_then_partial["hasPartial"], true);
        assert_eq!(commit_then_partial["clearPartial"], false);
        assert_eq!(commit_then_partial["committedText"], "你好");
        assert_eq!(commit_then_partial["openText"], "世");
    }
}
