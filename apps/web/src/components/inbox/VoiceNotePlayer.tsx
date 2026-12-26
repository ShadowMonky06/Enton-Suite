import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Mic, Pause, Play } from 'lucide-react';
import { formatVoiceDuration } from '../../lib/voice-recorder';

const VOICE_PLAY_EVENT = 'enton-voice-note-play';
const SPEED_OPTIONS = [1, 1.5, 2] as const;

interface VoiceNotePlayerProps {
  src: string;
  variant: 'outbound' | 'inbound' | 'preview';
  waveform?: number[];
  initialDurationSec?: number;
  compact?: boolean;
}

/**
 * Genera una forma de onda natural determinista por mensaje (para audios ya guardados
 * o entrantes desde WhatsApp) cuando no se tienen picos capturados en vivo.
 */
function buildDeterministicWaveform(seed: string, barCount: number): number[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < barCount; i++) {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    const norm = ((h >>> 0) % 1000) / 1000;
    // Envolvente orgánica de voz (baja en extremos, expresiva al centro)
    const env =
      0.55 + 0.45 * Math.sin(((i + 1) / (barCount + 1)) * Math.PI);
    bars.push(Math.max(0.18, Math.min(1, 0.18 + norm * 0.82 * env)));
  }
  return bars;
}

export const VoiceNotePlayer: React.FC<VoiceNotePlayerProps> = ({
  src,
  variant,
  waveform,
  initialDurationSec,
  compact = false,
}) => {
  const playerId = useId();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState<number>(
    initialDurationSec && Number.isFinite(initialDurationSec)
      ? initialDurationSec
      : 0
  );
  const [speedIdx, setSpeedIdx] = useState(0);

  const barCount = compact ? 24 : 28;
  const bars = useMemo(() => {
    if (waveform && waveform.length > 0) {
      if (waveform.length === barCount) return waveform;
      const out: number[] = [];
      for (let i = 0; i < barCount; i++) {
        const idx = Math.min(
          waveform.length - 1,
          Math.floor((i / barCount) * waveform.length)
        );
        out.push(Math.max(0.16, Math.min(1, waveform[idx])));
      }
      return out;
    }
    return buildDeterministicWaveform(src, barCount);
  }, [waveform, src, barCount]);

  // Actualizar duración inicial si cambia el segmento en preview
  useEffect(() => {
    if (initialDurationSec && Number.isFinite(initialDurationSec)) {
      setDuration((prev) => (prev > 0 ? prev : initialDurationSec));
    }
  }, [initialDurationSec]);

  // Reiniciar estado si cambia la URL del audio (por ej. al grabar un segundo tramo en vista previa)
  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    if (initialDurationSec && Number.isFinite(initialDurationSec)) {
      setDuration(initialDurationSec);
    } else {
      setDuration(0);
    }
  }, [src, initialDurationSec]);

  // Pausar automáticamente cuando otro reproductor de nota de voz empieza a sonar
  useEffect(() => {
    const onOtherPlay = (ev: Event) => {
      const custom = ev as CustomEvent<string>;
      if (custom.detail !== playerId && audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause();
      }
    };
    window.addEventListener(VOICE_PLAY_EVENT, onOtherPlay);
    return () => {
      window.removeEventListener(VOICE_PLAY_EVENT, onOtherPlay);
    };
  }, [playerId]);

  const togglePlay = async () => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) {
      window.dispatchEvent(
        new CustomEvent<string>(VOICE_PLAY_EVENT, { detail: playerId })
      );
      try {
        el.playbackRate = SPEED_OPTIONS[speedIdx];
        await el.play();
      } catch {
        setIsPlaying(false);
      }
    } else {
      el.pause();
    }
  };

  const cycleSpeed = () => {
    const nextIdx = (speedIdx + 1) % SPEED_OPTIONS.length;
    setSpeedIdx(nextIdx);
    if (audioRef.current) {
      audioRef.current.playbackRate = SPEED_OPTIONS[nextIdx];
    }
  };

  const handleSeek = (clientX: number) => {
    const el = audioRef.current;
    const track = trackRef.current;
    if (!el || !track) return;
    const effectiveDur =
      Number.isFinite(el.duration) && el.duration > 0 ? el.duration : duration;
    if (!effectiveDur || effectiveDur <= 0) return;
    const rect = track.getBoundingClientRect();
    const ratio = Math.max(
      0,
      Math.min(1, (clientX - rect.left) / Math.max(1, rect.width))
    );
    el.currentTime = ratio * effectiveDur;
    setCurrentTime(el.currentTime);
  };

  const effectiveDuration =
    duration > 0
      ? duration
      : initialDurationSec && initialDurationSec > 0
        ? initialDurationSec
        : 0;
  const progress =
    effectiveDuration > 0
      ? Math.max(0, Math.min(1, currentTime / effectiveDuration))
      : 0;

  const isOutbound = variant === 'outbound';
  const isPreview = variant === 'preview';

  const playBtnCls = isOutbound
    ? 'bg-white text-indigo-600 hover:bg-indigo-50 shadow-sm'
    : isPreview
      ? 'bg-emerald-500 text-white hover:bg-emerald-400 shadow-sm'
      : 'bg-indigo-600 text-white hover:bg-indigo-500 shadow-sm';

  const playedBarCls = isOutbound
    ? 'bg-white'
    : isPreview
      ? 'bg-emerald-500'
      : 'bg-indigo-500';

  const unplayedBarCls = isOutbound
    ? 'bg-white/35'
    : 'bg-slate-400/45';

  const dotCls = isOutbound
    ? 'bg-white shadow-sm'
    : isPreview
      ? 'bg-emerald-500 shadow-sm'
      : 'bg-indigo-500 shadow-sm';

  const metaTextCls = isOutbound
    ? 'text-white/90'
    : isPreview
      ? 'text-slate-300'
      : 'text-slate-400';

  const speedBtnCls = isOutbound
    ? 'bg-white/20 hover:bg-white/30 text-white'
    : isPreview
      ? 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700'
      : 'bg-slate-900/70 hover:bg-slate-900 text-slate-200 border border-slate-700/80';

  return (
    <div
      className={`flex items-center gap-2.5 select-none ${
        compact ? 'min-w-[190px] w-full' : 'min-w-[225px] sm:min-w-[255px]'
      }`}
    >
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onDurationChange={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onTimeUpdate={(e) => {
          setCurrentTime(e.currentTarget.currentTime);
        }}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => {
          setIsPlaying(false);
          setCurrentTime(0);
        }}
      />

      {/* Botón circular Play / Pause */}
      <button
        type="button"
        onClick={togglePlay}
        aria-label={isPlaying ? 'Pausar nota de voz' : 'Reproducir nota de voz'}
        className={`${
          compact ? 'h-8 w-8' : 'h-9 w-9'
        } rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-95 ${playBtnCls}`}
      >
        {isPlaying ? (
          <Pause className={compact ? 'h-3.5 w-3.5 fill-current' : 'h-4 w-4 fill-current'} />
        ) : (
          <Play
            className={`${
              compact ? 'h-3.5 w-3.5' : 'h-4 w-4'
            } fill-current translate-x-[1px]`}
          />
        )}
      </button>

      {/* Forma de onda interactiva + duración */}
      <div className="flex-1 min-w-0 space-y-1">
        <div
          ref={trackRef}
          role="slider"
          aria-label="Progreso de nota de voz"
          aria-valuemin={0}
          aria-valuemax={Math.round(effectiveDuration)}
          aria-valuenow={Math.round(currentTime)}
          tabIndex={0}
          onClick={(e) => handleSeek(e.clientX)}
          onKeyDown={(e) => {
            const el = audioRef.current;
            if (!el) return;
            if (e.key === 'ArrowRight') {
              el.currentTime = Math.min(effectiveDuration, el.currentTime + 2);
            } else if (e.key === 'ArrowLeft') {
              el.currentTime = Math.max(0, el.currentTime - 2);
            }
          }}
          className="relative h-7 flex items-center gap-[2.5px] cursor-pointer py-0.5"
        >
          {bars.map((heightRatio, idx) => {
            const barPos = (idx + 0.5) / bars.length;
            const isPlayed = progress > 0 && barPos <= progress;
            return (
              <span
                key={idx}
                style={{ height: `${Math.round(heightRatio * 100)}%` }}
                className={`flex-1 rounded-full min-w-[2px] transition-colors ${
                  isPlayed ? playedBarCls : unplayedBarCls
                }`}
              />
            );
          })}
          {/* Indicador de posición (scrubber dot) */}
          <span
            style={{ left: `calc(${(progress * 100).toFixed(2)}% - 5px)` }}
            className={`pointer-events-none absolute top-1/2 -translate-y-1/2 h-2.5 w-2.5 rounded-full transition-all ${dotCls}`}
          />
        </div>

        <div
          className={`flex items-center justify-between text-[10px] leading-none tabular-nums ${metaTextCls}`}
        >
          <span className="inline-flex items-center gap-1">
            <Mic className="h-2.5 w-2.5 opacity-80" />
            {isPlaying || currentTime > 0
              ? `${formatVoiceDuration(currentTime)} / ${formatVoiceDuration(effectiveDuration)}`
              : formatVoiceDuration(effectiveDuration)}
          </span>
        </div>
      </div>

      {/* Velocidad 1x / 1.5x / 2x estilo WhatsApp */}
      <button
        type="button"
        onClick={cycleSpeed}
        title="Cambiar velocidad de reproducción"
        className={`px-1.5 py-1 rounded-full text-[10px] font-bold tabular-nums shrink-0 transition-colors ${speedBtnCls}`}
      >
        {SPEED_OPTIONS[speedIdx]}×
      </button>
    </div>
  );
};
