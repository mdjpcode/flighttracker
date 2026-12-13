"use client";

import { useRef, useState } from "react";
import {
  ExternalLink,
  Info,
  Pause,
  Play,
  Radio,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { getAirport } from "@/lib/airports";
import type { Airport } from "@/lib/types";

interface AtcAudioDrawerProps {
  airportIatas: string[];
  onClose?: () => void;
}

export default function AtcAudioDrawer({
  airportIatas,
  onClose,
}: AtcAudioDrawerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [customUrl, setCustomUrl] = useState("");
  const [activeStreamUrl, setActiveStreamUrl] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);

  const airports = airportIatas
    .map((code) => getAirport(code))
    .filter((a): a is Airport => Boolean(a));

  async function handlePlayCustomStream(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = customUrl.trim();
    if (!trimmed) return;

    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        setStreamError("Please enter a valid http:// or https:// audio stream URL.");
        return;
      }
    } catch {
      setStreamError("Please enter a valid audio stream URL.");
      return;
    }

    setStreamError(null);
    setActiveStreamUrl(trimmed);

    if (audioRef.current) {
      audioRef.current.src = trimmed;
      try {
        await audioRef.current.play();
        setIsPlaying(true);
      } catch {
        setStreamError(
          "Could not start audio playback. Verify the URL is a direct browser-playable MP3/AAC/Icecast stream."
        );
        setIsPlaying(false);
      }
    }
  }

  function togglePlayback() {
    if (!audioRef.current || !activeStreamUrl) return;
    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
    } else {
      audioRef.current
        .play()
        .then(() => setIsPlaying(true))
        .catch(() =>
          setStreamError("Stream playback failed or was blocked by browser autoplay.")
        );
    }
  }

  function toggleMute() {
    if (!audioRef.current) return;
    audioRef.current.muted = !isMuted;
    setIsMuted(!isMuted);
  }

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-slate-800/90 bg-slate-950/92 p-4 shadow-2xl backdrop-blur-xl">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Radio className="h-4 w-4 text-sky-400" />
          <h3 className="text-sm font-semibold text-white">
            Pilot & Air Traffic Control Audio
          </h3>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="Close ATC Audio panel"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Airport ATC Feeds */}
      <div className="flex flex-col gap-2.5">
        {airports.map((airport) => (
          <div
            key={airport.iata}
            className="rounded-xl border border-slate-800/80 bg-slate-900/65 p-3"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-white">
                {airport.iata} · {airport.city}
              </span>
              <span className="font-mono text-[11px] text-slate-400">
                {airport.icao}
              </span>
            </div>

            {airport.atcRestrictedNote ? (
              <div className="mt-2 flex items-start gap-2 rounded-lg bg-slate-950/70 p-2 text-[11px] text-slate-400">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span>{airport.atcRestrictedNote}</span>
              </div>
            ) : (
              <div className="mt-2 flex flex-col gap-1.5">
                {airport.atcFeeds.map((feed) => (
                  <div
                    key={feed.id}
                    className="flex items-center justify-between gap-2 rounded-lg bg-slate-950/70 px-2.5 py-2"
                  >
                    <div>
                      <div className="text-xs font-medium text-slate-200">
                        {feed.label}
                      </div>
                      <div className="font-mono text-[10px] text-sky-400">
                        {feed.frequency} · {feed.facility}
                      </div>
                    </div>
                    {feed.liveAtcUrl && (
                      <a
                        href={feed.liveAtcUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-sky-500/35 bg-sky-500/15 px-2.5 py-1 text-[11px] font-medium text-sky-200 transition hover:bg-sky-500/25"
                      >
                        LiveATC
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* In-App Stream Player */}
      <div className="rounded-xl border border-slate-800/80 bg-slate-900/65 p-3">
        <div className="text-xs font-semibold text-slate-200">
          In-App Stream Player
        </div>
        <p className="mt-0.5 text-[11px] text-slate-400">
          Paste any licensed or personal Icecast / MP3 ATC stream URL to listen
          while tracking the 3D flight.
        </p>
        <form onSubmit={handlePlayCustomStream} className="mt-2 flex gap-2">
          <input
            type="url"
            value={customUrl}
            onChange={(e) => setCustomUrl(e.target.value)}
            placeholder="https://stream.example.com/atc.mp3"
            className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
          />
          <button
            type="submit"
            className="rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-sky-400"
          >
            Tune
          </button>
        </form>

        {streamError && (
          <p className="mt-2 text-[11px] text-rose-400">{streamError}</p>
        )}

        {activeStreamUrl && (
          <div className="mt-2.5 flex items-center justify-between rounded-lg bg-slate-950/90 px-3 py-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={togglePlayback}
                className="flex h-7 w-7 items-center justify-center rounded-full bg-sky-500 text-slate-950 hover:bg-sky-400"
                aria-label={isPlaying ? "Pause ATC stream" : "Play ATC stream"}
              >
                {isPlaying ? (
                  <Pause className="h-3.5 w-3.5" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
              </button>
              <span className="max-w-[160px] truncate font-mono text-[11px] text-slate-300">
                {activeStreamUrl}
              </span>
            </div>
            <button
              type="button"
              onClick={toggleMute}
              className="rounded-md p-1 text-slate-400 hover:text-white"
              aria-label={isMuted ? "Unmute" : "Mute"}
            >
              {isMuted ? (
                <VolumeX className="h-4 w-4" />
              ) : (
                <Volume2 className="h-4 w-4" />
              )}
            </button>
          </div>
        )}

        <audio
          ref={audioRef}
          onEnded={() => setIsPlaying(false)}
          onError={() => {
            setIsPlaying(false);
            setStreamError("Unable to load audio stream.");
          }}
        />
      </div>
    </div>
  );
}
