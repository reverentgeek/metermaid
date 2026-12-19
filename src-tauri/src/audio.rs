//! Tauri audio engine for the MeterMaid analyzer.

use std::sync::mpsc::{self, Receiver, RecvTimeoutError, SyncSender};
use std::time::Duration;

pub use metermaid_capture::{
    device_config, list_input_devices, DeviceConfig, DeviceInfo, StreamInfo,
};
use metermaid_capture::{drain_chunk_len, Capture};
use metermaid_dsp::{Analyzer, Metrics};
use serde::Serialize;
use tauri::{AppHandle, Emitter};

/// Emit cadence.
const EMIT_INTERVAL: Duration = Duration::from_millis(33);

/// Payload of the `meter-update` event: the analyzer's `Metrics` (flattened, so
/// the UI sees one object) plus capture health the analysis crate knows nothing
/// about. Kept here rather than on `Metrics` so `metermaid-dsp` stays free of
/// capture concerns.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct MeterUpdate {
    session_id: u64,
    #[serde(flatten)]
    metrics: Metrics,
    /// Audio the realtime callback dropped on ring overrun since the current
    /// measurement began (Start or the last Reset), in milliseconds. Non-zero
    /// means the analyzer missed audio, so integrated loudness and the held
    /// true peak may not reflect everything that was played.
    dropped_ms: f64,
}

#[derive(Serialize)]
pub struct Started {
    #[serde(flatten)]
    info: StreamInfo,
    generation: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct StreamError {
    session_id: u64,
    message: String,
}

/// Commands sent from Tauri command handlers to the audio engine thread.
pub enum Command {
    Start {
        session_id: u64,
        device: Option<String>,
        sample_rate: Option<u32>,
        /// Zero-based source channel indices to meter (1 or 2 entries).
        channels: Vec<u32>,
        reply: SyncSender<Result<Started, String>>,
    },
    Stop {
        session_id: u64,
        reply: SyncSender<()>,
    },
    Reset {
        session_id: u64,
        reply: SyncSender<Result<u64, String>>,
    },
}

/// Engine thread: owns the (non-Send) cpal stream + the SPSC consumer + the
/// `Analyzer`, services commands, and on a fixed cadence drains the ring and
/// emits `meter-update` events while capturing.
pub fn engine_loop(rx: Receiver<Command>, app: AppHandle) {
    // Emit on a dedicated thread so a slow/blocking UI emit can never stall the
    // realtime drain. If the UI falls behind, frames are dropped (coalesced to
    // the latest) rather than backing up the audio ring — the loudness analyzer
    // still receives every sample.
    let (emit_tx, emit_rx) = mpsc::sync_channel::<MeterUpdate>(1);
    let emit_app = app.clone();
    std::thread::spawn(move || {
        while let Ok(update) = emit_rx.recv() {
            let _ = emit_app.emit("meter-update", update);
        }
    });

    // The cpal stream is held only to keep capture alive (dropping it stops the
    // device); it is paired with its consumer and dropped-sample counter so all
    // three are torn down together.
    let mut active: Option<(u64, Capture)> = None;
    let mut analyzer = Analyzer::new();
    let mut drain = Vec::new();
    // Overrun tally for the current measurement. Cleared wherever the analyzer
    // starts a new measurement (Start, Stop, Reset) so it shares the
    // measurement's generation and the UI can discard stale counts with it.
    let mut dropped_total: u64 = 0;
    // Debug builds only: METERMAID_SIMULATE_OVERRUN fakes a 10 ms dropout per
    // emit tick so the dropped-audio warning can be checked without
    // actually starving the engine thread.
    #[cfg(debug_assertions)]
    let simulate_overrun = std::env::var_os("METERMAID_SIMULATE_OVERRUN").is_some();

    loop {
        match rx.recv_timeout(EMIT_INTERVAL) {
            Ok(Command::Start {
                session_id,
                device,
                sample_rate,
                channels,
                reply,
            }) => {
                active = None; // stop any existing stream first
                dropped_total = 0;
                let channels = channels
                    .into_iter()
                    .map(|channel| channel as usize)
                    .collect();
                let err_app = app.clone();
                let on_error = move |message: String, fatal| {
                    eprintln!("audio stream error: {message}");
                    if fatal {
                        let _ = err_app.emit(
                            "stream-error",
                            StreamError {
                                session_id,
                                message,
                            },
                        );
                    }
                };
                let result = (|| {
                    #[cfg(debug_assertions)]
                    if std::env::var_os("METERMAID_SIMULATE_ERROR").is_some() {
                        return Err("Couldn’t open input device for capture: simulated failure (METERMAID_SIMULATE_ERROR).".to_string());
                    }
                    let capture = metermaid_capture::open(
                        device.as_deref(),
                        sample_rate,
                        channels,
                        on_error,
                    )?;
                    analyzer.configure(
                        capture.info().sample_rate,
                        capture.selection().to_vec(),
                        capture.device_channels(),
                    )?;
                    if let Err(err) = capture.play() {
                        analyzer.shutdown();
                        return Err(err);
                    }
                    drain.resize(drain_chunk_len(capture.device_channels()), 0.0);
                    let info = capture.info().clone();
                    active = Some((session_id, capture));
                    Ok(Started {
                        info,
                        generation: analyzer.generation(),
                    })
                })();
                let _ = reply.send(result);
            }
            Ok(Command::Stop { session_id, reply }) => {
                // A late stop from a failing stream must never close its successor.
                if matches!(active, Some((id, _)) if id == session_id) {
                    active = None;
                    analyzer.shutdown();
                    dropped_total = 0;
                }
                let _ = reply.send(());
            }
            Ok(Command::Reset { session_id, reply }) => {
                let result = match active.as_mut() {
                    Some((id, capture)) if *id == session_id => Ok(reset_measurement(
                        capture,
                        &mut analyzer,
                        &mut dropped_total,
                    )),
                    _ => Err("Capture session is no longer active".into()),
                };
                let _ = reply.send(result);
            }
            Err(RecvTimeoutError::Timeout) => {
                if let Some((session_id, active)) = active.as_mut() {
                    loop {
                        let got = active.read(&mut drain);
                        if got == 0 {
                            break;
                        }
                        analyzer.process(&drain[..got]);
                    }
                    // Report any ring overruns the realtime callback tallied,
                    // off the realtime thread.
                    #[allow(unused_mut)]
                    let mut dropped = active.take_dropped_samples();
                    #[cfg(debug_assertions)]
                    if simulate_overrun {
                        let frames = u64::from(active.info().sample_rate) / 100;
                        dropped += frames * active.device_channels() as u64;
                    }
                    if dropped > 0 {
                        eprintln!("audio ring overrun: dropped {dropped} samples");
                        dropped_total = dropped_total.saturating_add(dropped);
                    }
                    // Non-blocking: drop this frame if the UI emit is behind.
                    let _ = emit_tx.try_send(MeterUpdate {
                        session_id: *session_id,
                        metrics: analyzer.metrics(),
                        dropped_ms: dropped_ms(
                            dropped_total,
                            active.device_channels(),
                            active.info().sample_rate,
                        ),
                    });
                }
            }
            Err(RecvTimeoutError::Disconnected) => break,
        }
    }
}

// Keep the reset boundary on the consumer thread, away from the callback.
trait PendingAudio {
    fn discard_pending(&mut self) -> usize;
    fn take_dropped_samples(&self) -> u64;
}

impl PendingAudio for Capture {
    fn discard_pending(&mut self) -> usize {
        Capture::discard_pending(self)
    }
    fn take_dropped_samples(&self) -> u64 {
        Capture::take_dropped_samples(self)
    }
}

fn reset_measurement(
    capture: &mut impl PendingAudio,
    analyzer: &mut Analyzer,
    dropped: &mut u64,
) -> u64 {
    capture.discard_pending();
    capture.take_dropped_samples();
    *dropped = 0;
    analyzer.reset();
    analyzer.generation()
}

/// Duration of `samples` interleaved samples on a `device_channels`-wide
/// stream at `sample_rate`, in milliseconds. The ring holds every device
/// channel, so a dropped frame is `device_channels` samples.
fn dropped_ms(samples: u64, device_channels: usize, sample_rate: u32) -> f64 {
    let per_sec = device_channels.max(1) as f64 * f64::from(sample_rate.max(1));
    samples as f64 * 1000.0 / per_sec
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Build a configured analyzer for the common mono-device case.
    fn analyzer(sample_rate: u32, device_channels: usize, sel: Vec<usize>) -> Analyzer {
        let mut a = Analyzer::new();
        a.configure(sample_rate, sel, device_channels).unwrap();
        a
    }

    #[test]
    fn reset_discards_queued_impulses_and_pending_overruns() {
        use std::cell::Cell;
        struct Queue(Vec<f32>, Cell<u64>);
        impl PendingAudio for Queue {
            fn discard_pending(&mut self) -> usize {
                std::mem::take(&mut self.0).len()
            }
            fn take_dropped_samples(&self) -> u64 {
                self.1.take()
            }
        }
        for stride in [1, 6] {
            let mut a = analyzer(48_000, stride, vec![stride - 1]);
            let mut pending = Queue(vec![1.; stride], Cell::new(8));
            let mut dropped = 10;
            let before = a.generation();
            let after = reset_measurement(&mut pending, &mut a, &mut dropped);
            assert_eq!(after, before + 1);
            assert_eq!(pending.take_dropped_samples() + dropped, 0);
            pending.0.extend(vec![0.; stride * 4800]);
            a.process(&pending.0);
            let m = a.metrics();
            assert_eq!(m.true_peak_max_db, metermaid_dsp::PEAK_FLOOR);
            assert_eq!(m.integrated, metermaid_dsp::LOUDNESS_FLOOR);
        }
    }

    // Regression test for the multichannel drain-alignment bug: the engine used
    // to drain the ring in fixed 8192-sample chunks, but 8192 isn't a multiple
    // of a 6-channel frame and `process` drops a trailing partial frame — so
    // every full chunk rotated the channel alignment of everything after it.
    #[test]
    fn chunked_draining_preserves_channel_alignment() {
        let stride = 6; // 6 does not divide 8192, so a naive chunk splits a frame
        let mut a = analyzer(48_000, stride, vec![2]);

        // Each channel carries a distinct constant so any rotation is visible.
        let frames = 4000; // more than two drain chunks' worth of samples
        let mut data = Vec::with_capacity(frames * stride);
        for _ in 0..frames {
            for c in 0..stride {
                data.push(c as f32 / 10.0);
            }
        }

        // Feed exactly the way engine_loop drains: fixed-size whole-frame chunks.
        for chunk in data.chunks(drain_chunk_len(stride)) {
            a.process(chunk);
        }

        let history = a.mono_history();
        assert_eq!(history.len(), frames);
        for &s in history {
            assert!(
                (s - 0.2).abs() < 1e-6,
                "channel alignment rotated: expected 0.2 (channel 3), got {s}"
            );
        }
    }

    // The ring is interleaved across every device channel, so the lost time
    // depends on the device width, not just the sample count.
    #[test]
    fn dropped_ms_accounts_for_device_channels() {
        assert_eq!(dropped_ms(0, 2, 48_000), 0.0);
        assert_eq!(dropped_ms(48_000, 1, 48_000), 1000.0);
        assert_eq!(dropped_ms(96_000, 2, 48_000), 1000.0);
        // 18-channel interface: 4,320 samples is 240 frames = 5 ms at 48 kHz.
        assert_eq!(dropped_ms(4_320, 18, 48_000), 5.0);
    }

    // The UI reads `meter-update` as one flat camelCase object: the overrun
    // count must sit beside the analyzer's fields (not nested), and those
    // fields must keep the names the TS `Metrics` interface expects.
    #[test]
    fn meter_update_serializes_flat_with_dropped_ms() {
        let mut a = analyzer(48_000, 1, vec![0]);
        a.process(&vec![0.25f32; 4800]);
        let update = MeterUpdate {
            session_id: 42,
            metrics: a.metrics(),
            dropped_ms: 12.5,
        };
        let json = serde_json::to_value(&update).unwrap();
        let obj = json.as_object().unwrap();
        assert_eq!(obj["sessionId"], 42);
        assert_eq!(obj["droppedMs"], 12.5);
        assert!(!obj.contains_key("metrics"), "metrics must be flattened");
        for key in ["integrated", "truePeakMaxDb", "spectrum", "generation"] {
            assert!(obj.contains_key(key), "missing flattened field {key}");
        }
    }
}
