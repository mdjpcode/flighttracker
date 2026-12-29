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
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/65 p-4 backdrop-blur-xs sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="custom-journey-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="trip-form my-4 w-full max-w-xl rounded-[28px] bg-md-surface-container-high p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Plane className="h-5 w-5 text-md-primary" />
            <h2 id="custom-journey-title" className="text-lg font-medium text-md-on-surface">
              Add a Trip
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-2 text-md-on-surface-variant hover:bg-md-surface-container-highest hover:text-md-on-surface"
            aria-label="Close modal"
          >
            <X className="h-5 w-5" />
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
