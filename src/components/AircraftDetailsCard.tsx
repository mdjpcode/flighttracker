"use client";

import { Camera, ExternalLink } from "lucide-react";
import type { AircraftEnrichment } from "@/lib/types";

interface AircraftDetailsCardProps {
  enrichment?: AircraftEnrichment | null;
  loading?: boolean;
  aircraftFallback?: string;
  registrationFallback?: string;
}

export default function AircraftDetailsCard({
  enrichment,
  loading = false,
  aircraftFallback,
  registrationFallback,
}: AircraftDetailsCardProps) {
  if (loading && !enrichment) {
    return (
      <div className="flex items-center gap-2 rounded-2xl bg-md-surface-container-high px-3.5 py-2.5 text-xs text-md-on-surface-variant">
        <Camera className="h-3.5 w-3.5 animate-pulse text-md-primary" />
        <span>Loading aircraft photo…</span>
      </div>
    );
  }

  if (!enrichment) {
    return (
      <p className="rounded-2xl bg-md-surface-container-high px-3.5 py-2.5 text-xs text-md-on-surface-variant">
        {aircraftFallback || "Aircraft"}
        {registrationFallback && registrationFallback !== "N/A"
          ? ` · ${registrationFallback}`
          : ""}{" "}
        — no photo available yet.
      </p>
    );
  }

  const hasMeta = Boolean(
    enrichment.typeName ||
      enrichment.icaoType ||
      enrichment.owner ||
      enrichment.route ||
      enrichment.routeChecked
  );

  if (!enrichment.photo && !hasMeta) {
    return (
      <p className="rounded-2xl bg-md-surface-container-high px-3.5 py-2.5 text-xs text-md-on-surface-variant">
        No additional aircraft details found.
      </p>
    );
  }

  return (
    <div className="overflow-hidden rounded-[18px] bg-md-surface-container-high">
      {enrichment.photo && (
        <a
          href={enrichment.photo.link}
          target="_blank"
          rel="noopener noreferrer"
          className="group relative block"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={enrichment.photo.largeSrc}
            alt={`Aircraft photo by ${enrichment.photo.photographer}`}
            className="h-36 w-full object-cover transition group-hover:brightness-110"
            loading="lazy"
            referrerPolicy="no-referrer"
          />
          <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-3 pt-5 pb-2 text-[10px] text-white/90">
            <span className="truncate">
              Photo: {enrichment.photo.photographer} / Planespotters.net
            </span>
            <ExternalLink className="h-3 w-3 shrink-0 opacity-80" />
          </div>
        </a>
      )}

      {hasMeta && (
        <div className="flex flex-col gap-0.5 px-3.5 py-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-medium text-md-on-surface">
              {enrichment.typeName || enrichment.icaoType || aircraftFallback || "Aircraft"}
              {enrichment.registration ? ` · ${enrichment.registration}` : ""}
            </span>
            {enrichment.route && (
              <span className="shrink-0 rounded-full bg-md-primary-container px-2 py-0.5 font-mono text-[10px] font-medium text-md-on-primary-container">
                {enrichment.route.originIata || enrichment.route.originIcao} →{" "}
                {enrichment.route.destIata || enrichment.route.destIcao}
              </span>
            )}
          </div>
          {enrichment.owner && (
            <span className="truncate text-[11px] text-md-on-surface-variant">
              {enrichment.owner}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
