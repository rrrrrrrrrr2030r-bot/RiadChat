import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Music, Pause, Play, Square, Upload, FileAudio } from 'lucide-react';

type RoomAudioPickerProps = {
  onFileSelected?: (fileName: string) => void;
};

export const RoomAudioPicker: React.FC<RoomAudioPickerProps> = ({ onFileSelected }) => {
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string>('');
  const [isPlaying, setIsPlaying] = useState(false);
  const [stopTimerMin, setStopTimerMin] = useState(0); // 0 = off
  const urlRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const cleanupUrl = useCallback(() => {
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => cleanupUrl();
  }, [cleanupUrl]);

  useEffect(() => {
    if (audioUrl && audioRef.current) {
      const el = audioRef.current;
      el.play().then(() => setIsPlaying(true)).catch(() => setIsPlaying(false));
    }
  }, [audioUrl]);

  // Stop timer (Farah review request): auto-pause after N minutes.
  useEffect(() => {
    if (!isPlaying || stopTimerMin <= 0) return;
    const id = window.setTimeout(() => {
      const el = audioRef.current;
      if (el) el.pause();
      setIsPlaying(false);
    }, stopTimerMin * 60 * 1000);
    return () => window.clearTimeout(id);
  }, [isPlaying, stopTimerMin]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('audio/') && !/\.(mp3|wav|m4a|ogg|aac|flac|webm)$/i.test(file.name)) {
      return;
    }
    cleanupUrl();
    const newUrl = URL.createObjectURL(file);
    urlRef.current = newUrl;
    setAudioUrl(newUrl);
    setFileName(file.name);
    onFileSelected?.(file.name);
  };

  const handleTogglePlay = () => {
    const el = audioRef.current;
    if (!el || !audioUrl) return;
    if (el.paused) {
      void el.play().catch(() => setIsPlaying(false));
    } else {
      el.pause();
    }
  };

  const handleStop = () => {
    const el = audioRef.current;
    if (!el) return;
    el.pause();
    el.currentTime = 0;
    setIsPlaying(false);
  };

  const handleRemove = () => {
    handleStop();
    cleanupUrl();
    setAudioUrl(null);
    setFileName('');
  };

  return (
    <div
      dir="rtl"
      className="w-full rounded-2xl bg-gradient-to-l from-violet-500/85 via-blue-500/85 to-sky-400/85 backdrop-blur-sm border border-white/50 px-3 py-2 space-y-2"
    >
      <div className="flex items-center gap-2">
        <span className="shrink-0 w-7 h-7 rounded-xl bg-gradient-to-br from-violet-500 to-blue-500 text-white flex items-center justify-center">
          <Music className="w-4 h-4" />
        </span>
        <span className="flex-1 min-w-0 text-[11px] font-bold text-white truncate">
          {fileName || 'تشغيل ملف صوتي من جهازك'}
        </span>
        <input
          ref={fileInputRef}
          type="file"
          accept="audio/*"
          onChange={handleFileChange}
          className="hidden"
          aria-label="اختيار ملف صوتي"
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-gradient-to-l from-violet-600 to-blue-500 text-white text-[10px] font-bold cursor-pointer active:scale-95 transition-transform"
        >
          <Upload className="w-3.5 h-3.5" />
          اختر ملف صوتي
        </button>
        <select
          value={stopTimerMin}
          onChange={(e) => setStopTimerMin(Number(e.target.value))}
          aria-label="مؤقت إيقاف التشغيل"
          className="shrink-0 rounded-full bg-white/20 border border-white/50 text-white text-[10px] font-bold px-2 py-1.5 cursor-pointer"
        >
          <option value={0} className="text-slate-900">إيقاف تلقائي: لا</option>
          <option value={15} className="text-slate-900">15 دقيقة</option>
          <option value={30} className="text-slate-900">30 دقيقة</option>
          <option value={60} className="text-slate-900">60 دقيقة</option>
        </select>
      </div>

      {audioUrl && (
        <div className="flex items-center gap-2">
          <audio
            ref={audioRef}
            src={audioUrl}
            controls
            className="flex-1 min-w-0 h-9 w-full"
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onEnded={() => setIsPlaying(false)}
          />
          <button
            type="button"
            onClick={handleTogglePlay}
            aria-label={isPlaying ? 'إيقاف مؤقت' : 'تشغيل'}
            className="shrink-0 w-9 h-9 rounded-full bg-gradient-to-l from-violet-600 to-blue-500 text-white flex items-center justify-center cursor-pointer active:scale-95"
          >
            {isPlaying ? <Pause className="w-4 h-4 fill-white" /> : <Play className="w-4 h-4 fill-white" />}
          </button>
          <button
            type="button"
            onClick={handleStop}
            aria-label="إيقاف"
            className="shrink-0 w-9 h-9 rounded-full bg-white/10 text-white flex items-center justify-center cursor-pointer active:scale-95"
          >
            <Square className="w-4 h-4 fill-white" />
          </button>
        </div>
      )}

      {audioUrl && fileName && (
        <div className="flex items-center justify-between gap-2 text-[10px] text-slate-300">
          <span className="inline-flex items-center gap-1 truncate min-w-0">
            <FileAudio className="w-3 h-3 shrink-0 text-violet-300" />
            <span className="truncate">{fileName}</span>
          </span>
          <button
            type="button"
            onClick={handleRemove}
            className="shrink-0 px-2 py-0.5 rounded-full bg-white/10 text-white font-bold cursor-pointer hover:bg-rose-600/60"
          >
            إزالة
          </button>
        </div>
      )}

      {!audioUrl && (
        <p className="text-[10px] text-slate-400 leading-snug">
          اختر ملف MP3 أو WAV أو OGG من هاتفك وسيشغّل فورًا هنا داخل الغرفة أثناء الدردشة — يبقى على جهازك فقط.
        </p>
      )}
    </div>
  );
};
