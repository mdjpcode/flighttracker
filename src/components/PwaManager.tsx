"use client";

import { useEffect } from "react";

interface PwaManagerProps {
  onOnlineChange?: (isOffline: boolean) => void;
}

/**
 * Registers the offline service worker in production builds and reports
 * browser online/offline transitions so the UI can flag cached/offline state.
 */
export default function PwaManager({ onOnlineChange }: PwaManagerProps) {
  useEffect(() => {
    const syncOnline = () => {
      onOnlineChange?.(!navigator.onLine);
    };

    syncOnline();
    window.addEventListener("online", syncOnline);
    window.addEventListener("offline", syncOnline);

    if (
      process.env.NODE_ENV === "production" &&
      "serviceWorker" in navigator
    ) {
      navigator.serviceWorker
        .register("/sw.js", { scope: "/" })
        .catch(() => {
          // Non-fatal: app still works online and persists trips in localStorage.
        });
    }

    return () => {
      window.removeEventListener("online", syncOnline);
      window.removeEventListener("offline", syncOnline);
    };
  }, [onOnlineChange]);

  return null;
}
