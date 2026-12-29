import React, { useEffect, useRef, useState } from 'react';
import { Square, Trash2 } from 'lucide-react';
import { DraftAttachment } from '../types';
import { formatDuration } from '../lib/encoding';
import { processAudioBlob } from '../lib/media';

interface VoiceRecorderBarProps {
  onRecorded: (attachment: DraftAttachment) => void;
  onCancel: () => void;
  onError: (message: string) => void;
}

const METER_BARS = 18;

function pickBestAudioMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) {
    return undefined;
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
  ];
  return candidates.find((m) => MediaRecorder.isTypeSupported(m));
}

export const VoiceRecorderBar: React.FC<VoiceRecorderBarProps> = ({
  onRecorded,
  onCancel,
  onError,
}) => {
  const [elapsedSec, setElapsedSec] = useState(0);
  const [levels, setLevels] = useState<number[]>(() => Array(METER_BARS).fill(0.14));
  const [stopping, setStopping] = useState(false);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef<number>(Date.now());
  const cancelledRef = useRef<boolean>(false);

  const cleanupHardware = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => {
    let mounted = true;
    cancelledRef.current = false;

    const startRecording = async () => {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        onError('Offline voice recording is not supported in this browser.');
        onCancel();
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });

        if (!mounted) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;

        // Live Web Audio API level meter
        try {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          const ctx = new AudioCtx();
          audioCtxRef.current = ctx;
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 64;
          analyser.smoothingTimeConstant = 0.72;
          source.connect(analyser);

          const freqData = new Uint8Array(analyser.frequencyBinCount);
          const tickMeter = () => {
            analyser.getByteFrequencyData(freqData);
            const nextLevels: number[] = [];
            for (let i = 0; i < METER_BARS; i++) {
              const binIdx = Math.min(freqData.length - 1, Math.floor((i * freqData.length) / METER_BARS));
              const norm = Math.max(0.14, Math.min(1, freqData[binIdx] / 190));
              nextLevels.push(norm);
            }
            setLevels(nextLevels);
            rafRef.current = requestAnimationFrame(tickMeter);
          };
          rafRef.current = requestAnimationFrame(tickMeter);
        } catch {
          // AudioContext optional; recording still proceeds
        }

        const mimeType = pickBestAudioMimeType();
        const options: MediaRecorderOptions = {
          audioBitsPerSecond: 32000, // 32 kbps Opus voice memo
        };
        if (mimeType) {
          options.mimeType = mimeType;
        }

        const recorder = new MediaRecorder(stream, options);
        recorderRef.current = recorder;
        chunksRef.current = [];
        startedAtRef.current = Date.now();

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            chunksRef.current.push(ev.data);
          }
        };

        recorder.onstop = async () => {
          const durationSec = Math.max(0.5, (Date.now() - startedAtRef.current) / 1000);
          cleanupHardware();

          if (cancelledRef.current) {
            onCancel();
            return;
          }

          const finalMime = recorder.mimeType || mimeType || 'audio/webm;codecs=opus';
          const blob = new Blob(chunksRef.current, { type: finalMime });

          if (blob.size === 0) {
            onError('Voice memo was empty. Please try recording again.');
            onCancel();
            return;
          }

          try {
            const attachment = await processAudioBlob(blob, durationSec, 'voice-memo.webm');
            onRecorded(attachment);
          } catch (err) {
            onError(err instanceof Error ? err.message : 'Failed to process voice memo.');
            onCancel();
          }
        };

        recorder.start(250);
        timerRef.current = window.setInterval(() => {
          setElapsedSec(Math.floor((Date.now() - startedAtRef.current) / 1000));
        }, 250);
      } catch (err) {
        cleanupHardware();
        const msg =
          err instanceof DOMException && err.name === 'NotAllowedError'
            ? 'Microphone permission denied. Enable mic access in Chrome site settings.'
            : 'Unable to start microphone recording.';
        onError(msg);
        onCancel();
      }
    };

    void startRecording();

    return () => {
      mounted = false;
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        cancelledRef.current = true;
        recorderRef.current.stop();
      }
      cleanupHardware();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCancel = () => {
    cancelledRef.current = true;
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    } else {
      cleanupHardware();
      onCancel();
    }
  };

  const handleStopAndSave = () => {
    if (stopping) return;
    setStopping(true);
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    } else {
      cleanupHardware();
      onCancel();
    }
  };

  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#FB923C]/40 bg-[#181C22] px-3 py-2">
      <button
        type="button"
        onClick={handleCancel}
        className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[#8B9BB0] transition-colors hover:bg-[#222B35] hover:text-[#FCA5A5]"
        aria-label="Cancel voice recording"
      >
        <Trash2 className="h-5 w-5" />
      </button>

      <div className="flex flex-1 items-center gap-3 overflow-hidden">
        <div className="flex items-center gap-2 shrink-0">
          <span className="h-2.5 w-2.5 rounded-full bg-[#FB923C]" aria-hidden="true" />
          <span className="font-mono text-sm font-semibold tabular-nums text-[#E6EDF3]">
            {formatDuration(elapsedSec)}
          </span>
          <span className="hidden text-xs font-mono text-[#8B9BB0] sm:inline">
            32 kbps
          </span>
        </div>

        <div
          className="flex h-7 flex-1 items-center justify-center gap-[3px] overflow-hidden"
          aria-hidden="true"
        >
          {levels.map((lv, idx) => (
            <span
              key={idx}
              className="h-full w-[3px] rounded-full bg-[#9BF2FF] transition-transform duration-75"
              style={{ transform: `scaleY(${lv.toFixed(2)})` }}
            />
          ))}
        </div>
      </div>

      <button
        type="button"
        onClick={handleStopAndSave}
        disabled={stopping}
        className="flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#9BF2FF] px-3.5 text-sm font-semibold text-[#0B1117] transition-transform active:scale-[0.98] disabled:opacity-60 whitespace-nowrap shrink-0"
      >
        <Square className="h-3.5 w-3.5 fill-current" />
        <span>{stopping ? 'Saving' : 'Attach'}</span>
      </button>
    </div>
  );
};
