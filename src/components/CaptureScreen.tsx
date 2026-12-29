import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Image as ImageIcon,
  Mic,
  Pause,
  Pencil,
  Play,
  Send,
  X,
} from 'lucide-react';
import {
  DROP_CATEGORIES,
  DraftAttachment,
  DropCategory,
  OutboxDrop,
  SyncedDropRecord,
} from '../types';
import { formatBytes, formatDuration, formatRelativeTime } from '../lib/encoding';
import { processImageBlob } from '../lib/media';
import { SketchModal } from './SketchModal';
import { VoiceRecorderBar } from './VoiceRecorderBar';

interface CaptureScreenProps {
  games: string[];
  selectedGame: string;
  onSelectGame: (game: string) => void;
  selectedCategory: DropCategory;
  onSelectCategory: (cat: DropCategory) => void;
  urgent: boolean;
  onToggleUrgent: () => void;
  text: string;
  onTextChange: (val: string) => void;
  attachments: DraftAttachment[];
  onAddAttachments: (items: DraftAttachment[]) => void;
  onReplaceAttachment: (localId: string, replacement: DraftAttachment) => void;
  onRemoveAttachment: (localId: string) => void;
  onSubmitDrop: () => Promise<void>;
  submitting: boolean;
  repoConfigured: boolean;
  outbox: OutboxDrop[];
  syncedHistory: SyncedDropRecord[];
  onOpenQueue: () => void;
  onOpenSettings: () => void;
}

export const CaptureScreen: React.FC<CaptureScreenProps> = ({
  games,
  selectedGame,
  onSelectGame,
  selectedCategory,
  onSelectCategory,
  urgent,
  onToggleUrgent,
  text,
  onTextChange,
  attachments,
  onAddAttachments,
  onReplaceAttachment,
  onRemoveAttachment,
  onSubmitDrop,
  submitting,
  repoConfigured,
  outbox,
  syncedHistory,
  onOpenQueue,
  onOpenSettings,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const camInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  const [sketchOpen, setSketchOpen] = useState(false);
  const [sketchBg, setSketchBg] = useState<DraftAttachment | null>(null);
  const [recordingVoice, setRecordingVoice] = useState(false);
  const [processingMedia, setProcessingMedia] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);

  // Audio playback preview state
  const [playingAudioId, setPlayingAudioId] = useState<string | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    // Autofocus capture textarea for <2s to drop
    const timer = window.setTimeout(() => {
      textareaRef.current?.focus({ preventScroll: true });
    }, 60);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    return () => {
      if (audioElRef.current) {
        audioElRef.current.pause();
        audioElRef.current = null;
      }
    };
  }, []);

  const handleImageFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setProcessingMedia(true);
    setMediaError(null);
    const results: DraftAttachment[] = [];
    const errors: string[] = [];

    for (const file of Array.from(fileList)) {
      if (!file.type.startsWith('image/')) {
        errors.push(`Skipped unsupported file: ${file.name}`);
        continue;
      }
      try {
        const processed = await processImageBlob(file, file.name);
        results.push(processed);
      } catch (err) {
        errors.push(err instanceof Error ? err.message : `Could not compress ${file.name}`);
      }
    }

    if (results.length > 0) {
      onAddAttachments(results);
    }
    if (errors.length > 0) {
      setMediaError(errors[0]);
    }
    setProcessingMedia(false);
  };

  const handlePaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const imageFiles: File[] = [];
    for (const item of Array.from(items)) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) imageFiles.push(file);
      }
    }
    if (imageFiles.length === 0) return;

    e.preventDefault();
    setProcessingMedia(true);
    setMediaError(null);
    const added: DraftAttachment[] = [];
    for (const file of imageFiles) {
      try {
        added.push(await processImageBlob(file, file.name || 'pasted-image.webp'));
      } catch (err) {
        setMediaError(err instanceof Error ? err.message : 'Failed to compress pasted image');
      }
    }
    if (added.length > 0) onAddAttachments(added);
    setProcessingMedia(false);
  };

  const togglePlayAudio = (att: DraftAttachment) => {
    if (playingAudioId === att.localId && audioElRef.current) {
      audioElRef.current.pause();
      setPlayingAudioId(null);
      return;
    }
    if (audioElRef.current) {
      audioElRef.current.pause();
    }
    const audio = new Audio(att.previewUrl);
    audioElRef.current = audio;
    audio.onended = () => setPlayingAudioId(null);
    audio.onerror = () => setPlayingAudioId(null);
    setPlayingAudioId(att.localId);
    void audio.play().catch(() => setPlayingAudioId(null));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      if (canDrop) {
        void onSubmitDrop();
      }
    }
  };

  const canDrop = (text.trim().length > 0 || attachments.length > 0) && !submitting && !processingMedia;
  const imageAttachments = attachments.filter((a) => a.kind === 'image');

  return (
    <div className="mx-auto flex h-full w-full max-w-6xl flex-1 flex-col lg:grid lg:grid-cols-12 lg:gap-6 lg:px-6 lg:py-4">
      {/* Main Capture Column (full height on mobile, 7 cols on desktop) */}
      <div className="flex min-h-0 flex-1 flex-col lg:col-span-7 lg:rounded-2xl lg:border lg:border-[#223242] lg:bg-[#131D26]/55 lg:overflow-hidden">
        {/* Sticky horizontal Game pills */}
        <div className="sticky top-0 z-10 border-b border-[#1D2B38] bg-[#0B1117]/95 px-3 py-2 backdrop-blur-md lg:bg-[#131D26]/95 lg:px-4">
          <div
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar"
            role="radiogroup"
            aria-label="Target game project"
          >
            {games.map((game) => {
              const active = selectedGame === game;
              return (
                <button
                  key={game}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => onSelectGame(game)}
                  className={`min-h-[38px] rounded-xl px-3.5 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-[#9BF2FF] text-[#0B1117]'
                      : 'bg-[#131D26] text-[#9FB0C4] hover:bg-[#1A2734] hover:text-[#E6EDF3] lg:bg-[#0E161E]'
                  }`}
                >
                  {game}
                </button>
              );
            })}
          </div>
        </div>

        {/* Category chips */}
        <div className="border-b border-[#17232E] px-3 py-2 lg:px-4">
          <div
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar"
            role="radiogroup"
            aria-label="Drop category"
          >
            {DROP_CATEGORIES.map((cat) => {
              const active = selectedCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => onSelectCategory(cat)}
                  className={`min-h-[36px] rounded-lg px-3 text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-[#1D3140] text-[#9BF2FF] ring-1 ring-[#9BF2FF]/45'
                      : 'text-[#8B9BB0] hover:bg-[#131D26] hover:text-[#E6EDF3]'
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        </div>

        {/* Textarea capture surface — Gboard native mic dictation friendly, >= 16px */}
        <div className="flex min-h-0 flex-1 flex-col px-3.5 pt-3 pb-2 lg:px-4">
          <textarea
            ref={textareaRef}
            value={text}
            onChange={(e) => onTextChange(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder={`Drop a ${selectedCategory} for ${selectedGame}... Tap keyboard mic to dictate, or attach a photo, sketch, or voice memo.`}
            aria-label="Capture note"
            enterKeyHint="enter"
            className="min-h-[120px] w-full flex-1 resize-none bg-transparent text-base leading-relaxed text-[#E6EDF3] placeholder:text-[#5B6D82] focus:outline-none"
          />

          {mediaError && (
            <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-[#F87171]/35 bg-[#2A151B] px-3 py-2 text-xs text-[#FCA5A5]">
              <span>{mediaError}</span>
              <button
                type="button"
                onClick={() => setMediaError(null)}
                className="flex h-7 w-7 items-center justify-center rounded-lg hover:bg-white/10"
                aria-label="Dismiss error"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Dismissible attachment preview strip */}
          {(attachments.length > 0 || processingMedia) && (
            <div className="mt-2 flex items-center gap-2.5 overflow-x-auto pb-1 no-scrollbar">
              {processingMedia && (
                <div className="flex h-16 min-w-[112px] items-center justify-center rounded-xl border border-[#223242] bg-[#131D26] px-3 text-xs text-[#9BF2FF] shrink-0">
                  Compressing...
                </div>
              )}

              {attachments.map((att) =>
                att.kind === 'image' ? (
                  <div
                    key={att.localId}
                    className="group relative flex h-20 w-24 shrink-0 overflow-hidden rounded-xl border border-[#223242] bg-[#131D26]"
                  >
                    <img
                      src={att.previewUrl}
                      alt={att.name || 'Attached photo'}
                      className="h-full w-full object-cover"
                    />
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent px-1.5 py-1 text-[10px] font-mono tabular-nums text-[#E6EDF3]">
                      {formatBytes(att.bytes)}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSketchBg(att);
                        setSketchOpen(true);
                      }}
                      className="absolute bottom-1 right-1 flex h-7 w-7 items-center justify-center rounded-lg bg-[#0B1117]/85 text-[#9BF2FF] backdrop-blur-xs hover:bg-[#0B1117]"
                      aria-label="Annotate image"
                      title="Annotate screenshot"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveAttachment(att.localId)}
                      className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-[#0B1117]/85 text-[#E6EDF3] hover:bg-[#7F1D1D]"
                      aria-label="Remove image"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <div
                    key={att.localId}
                    className="relative flex h-20 min-w-[168px] shrink-0 items-center gap-2.5 rounded-xl border border-[#223242] bg-[#131D26] px-3 pr-8"
                  >
                    <button
                      type="button"
                      onClick={() => togglePlayAudio(att)}
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#1D3140] text-[#9BF2FF] transition-colors hover:bg-[#253F52]"
                      aria-label={playingAudioId === att.localId ? 'Pause voice memo' : 'Play voice memo'}
                    >
                      {playingAudioId === att.localId ? (
                        <Pause className="h-4 w-4 fill-current" />
                      ) : (
                        <Play className="h-4 w-4 translate-x-[1px] fill-current" />
                      )}
                    </button>
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[#E6EDF3]">Voice memo</div>
                      <div className="font-mono text-[11px] tabular-nums text-[#8B9BB0]">
                        {att.duration_sec ? formatDuration(att.duration_sec) : 'Audio'} ·{' '}
                        {formatBytes(att.bytes)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (playingAudioId === att.localId && audioElRef.current) {
                          audioElRef.current.pause();
                          setPlayingAudioId(null);
                        }
                        onRemoveAttachment(att.localId);
                      }}
                      className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-[#0B1117]/80 text-[#8B9BB0] hover:bg-[#7F1D1D] hover:text-white"
                      aria-label="Remove voice memo"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )
              )}
            </div>
          )}
        </div>

        {/* Hidden file inputs: Cam (with capture="environment") and Gallery (multiple, no capture) */}
        <input
          ref={camInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={(e) => {
            void handleImageFiles(e.target.files);
            e.target.value = '';
          }}
          className="hidden"
        />
        <input
          ref={galleryInputRef}
          type="file"
          accept="image/*"
          multiple
          onChange={(e) => {
            void handleImageFiles(e.target.files);
            e.target.value = '';
          }}
          className="hidden"
        />

        {/* Bottom Action Dock pinned cleanly above Android soft keyboard */}
        <div className="border-t border-[#1D2B38] bg-[#131D26] px-2.5 py-2 pb-safe lg:px-4 lg:py-3">
          {recordingVoice ? (
            <VoiceRecorderBar
              onRecorded={(att) => {
                onAddAttachments([att]);
                setRecordingVoice(false);
              }}
              onCancel={() => setRecordingVoice(false)}
              onError={(msg) => setMediaError(msg)}
            />
          ) : (
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-0.5 sm:gap-1">
                <button
                  type="button"
                  onClick={() => camInputRef.current?.click()}
                  className="flex min-h-[44px] min-w-[44px] flex-col items-center justify-center rounded-xl px-2 text-[#9FB0C4] transition-colors hover:bg-[#1A2734] hover:text-[#E6EDF3]"
                  aria-label="Camera photo"
                  title="Camera"
                >
                  <Camera className="h-5 w-5" />
                  <span className="mt-0.5 text-[10px] font-medium">Cam</span>
                </button>

                <button
                  type="button"
                  onClick={() => galleryInputRef.current?.click()}
                  className="flex min-h-[44px] min-w-[44px] flex-col items-center justify-center rounded-xl px-2 text-[#9FB0C4] transition-colors hover:bg-[#1A2734] hover:text-[#E6EDF3]"
                  aria-label="Photo gallery"
                  title="Gallery"
                >
                  <ImageIcon className="h-5 w-5" />
                  <span className="mt-0.5 text-[10px] font-medium">Gallery</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setSketchBg(null);
                    setSketchOpen(true);
                  }}
                  className="flex min-h-[44px] min-w-[44px] flex-col items-center justify-center rounded-xl px-2 text-[#9FB0C4] transition-colors hover:bg-[#1A2734] hover:text-[#E6EDF3]"
                  aria-label="Quick sketch or screenshot annotation"
                  title="Sketch"
                >
                  <Pencil className="h-5 w-5" />
                  <span className="mt-0.5 text-[10px] font-medium">Sketch</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMediaError(null);
                    setRecordingVoice(true);
                  }}
                  className="flex min-h-[44px] min-w-[44px] flex-col items-center justify-center rounded-xl px-2 text-[#9FB0C4] transition-colors hover:bg-[#1A2734] hover:text-[#E6EDF3]"
                  aria-label="Record offline voice memo"
                  title="Voice memo (32 kbps Opus)"
                >
                  <Mic className="h-5 w-5" />
                  <span className="mt-0.5 text-[10px] font-medium">Voice</span>
                </button>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onToggleUrgent}
                  aria-pressed={urgent}
                  aria-label={urgent ? 'Urgent enabled' : 'Mark urgent'}
                  title="Toggle Urgent (!)"
                  className={`flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-xl border px-2.5 text-sm font-bold transition-colors whitespace-nowrap shrink-0 ${
                    urgent
                      ? 'border-[#FB923C]/70 bg-[#FB923C]/20 text-[#FB923C]'
                      : 'border-[#223242] bg-[#0B1117] text-[#8B9BB0] hover:text-[#E6EDF3]'
                  }`}
                >
                  <AlertTriangle className="h-4 w-4" />
                  <span className="text-xs">!</span>
                </button>

                <button
                  type="button"
                  onClick={() => void onSubmitDrop()}
                  disabled={!canDrop}
                  className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#9BF2FF] px-4 text-sm font-bold text-[#0B1117] transition-transform active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-35 whitespace-nowrap shrink-0"
                >
                  <Send className="h-4 w-4 stroke-[2.25]" />
                  <span>{submitting ? 'Saving' : 'Drop'}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Desktop Studio Side Rail (expands gracefully on >=1024px without affecting mobile) */}
      <aside className="hidden lg:col-span-5 lg:flex lg:flex-col lg:gap-4">
        <div className="rounded-2xl border border-[#223242] bg-[#131D26] p-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-[#E6EDF3]">Outbox Queue</h2>
            <button
              type="button"
              onClick={onOpenQueue}
              className="text-xs font-medium text-[#9BF2FF] hover:underline whitespace-nowrap shrink-0"
            >
              Open Queue &amp; Pulse
            </button>
          </div>

          {!repoConfigured && (
            <div className="mt-3 rounded-xl border border-[#223242] bg-[#0B1117] p-3.5">
              <p className="text-xs leading-relaxed text-[#9FB0C4]">
                Drops save locally in IndexedDB right away. Pair your private GitHub inbox repo in Settings when ready to sync.
              </p>
              <button
                type="button"
                onClick={onOpenSettings}
                className="mt-2.5 text-xs font-semibold text-[#9BF2FF] hover:underline"
              >
                Configure GitHub Repo
              </button>
            </div>
          )}

          {outbox.length === 0 ? (
            <p className="mt-3 text-sm text-[#8B9BB0]">
              Outbox clear. All captured drops are synced.
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-[#1D2B38]">
              {outbox.slice(0, 4).map((item) => (
                <li key={item.id} className="py-2.5 first:pt-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2 text-xs text-[#8B9BB0]">
                    <span className="truncate">
                      {item.game} · {item.category}
                      {item.urgency === 'urgent' ? ' · Urgent' : ''}
                    </span>
                    <span
                      className={`font-mono text-[11px] shrink-0 ${
                        item.status === 'failed'
                          ? 'text-[#FCA5A5]'
                          : item.status === 'uploading'
                          ? 'text-[#9BF2FF]'
                          : 'text-[#8B9BB0]'
                      }`}
                    >
                      {item.status === 'uploading'
                        ? 'Uploading'
                        : item.status === 'failed'
                        ? `HTTP ${item.lastHttpStatus || 'ERR'}`
                        : 'Queued'}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-sm text-[#E6EDF3]">
                    {item.text || `${item.attachments.length} attachment(s)`}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-2xl border border-[#223242] bg-[#131D26] p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#E6EDF3]">Recent Synced</h2>
            <span className="font-mono text-xs tabular-nums text-[#8B9BB0]">
              {syncedHistory.length}/20
            </span>
          </div>
          {syncedHistory.length === 0 ? (
            <p className="mt-3 text-sm text-[#8B9BB0]">
              Committed drops will appear here with their repository paths.
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-[#1D2B38]">
              {syncedHistory.slice(0, 5).map((rec) => (
                <li key={rec.id} className="py-2.5 first:pt-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2 text-xs text-[#8B9BB0]">
                    <span>
                      {rec.game} · {rec.category}
                    </span>
                    <span className="font-mono text-[11px] tabular-nums">
                      {formatRelativeTime(rec.syncedAt)}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-1 text-sm text-[#E6EDF3]">
                    {rec.text || `${rec.attachmentCount} attachment(s)`}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>

      {/* 3-color HTML5 Canvas Sketch & Screenshot Annotation Modal */}
      <SketchModal
        open={sketchOpen}
        initialBackground={sketchBg}
        availablePhotos={imageAttachments}
        onClose={() => {
          setSketchOpen(false);
          setSketchBg(null);
        }}
        onSave={(attachment, replacedLocalId) => {
          if (replacedLocalId) {
            onReplaceAttachment(replacedLocalId, attachment);
          } else {
            onAddAttachments([attachment]);
          }
        }}
      />
    </div>
  );
};
