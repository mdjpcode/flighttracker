"use client";

import { useEffect } from "react";
import { Plane, X } from "lucide-react";
import type { Journey } from "@/lib/types";
import JourneySetupForm from "./JourneySetupForm";

interface CustomJourneyModalProps {
  onClose: () => void;
  onCreate: (journey: Journey) => void;
  flightsConfigured?: boolean;
  initialPresetId?: string | null;
}

export default function CustomJourneyModal({
  onClose,
  onCreate,
  flightsConfigured = true,
  initialPresetId = "man-ams-plq",
}: CustomJourneyModalProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/80 p-4 backdrop-blur-sm sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="custom-journey-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="my-4 w-full max-w-xl rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Plane className="h-4 w-4 text-sky-400" />
            <h2 id="custom-journey-title" className="text-base font-semibold text-white">
              Add a Trip
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <JourneySetupForm
          onCreate={(journey) => {
            onCreate(journey);
            onClose();
          }}
          onCancel={onClose}
          flightsConfigured={flightsConfigured}
          initialPresetId={initialPresetId}
        />
      </div>
    </div>
  );
}
