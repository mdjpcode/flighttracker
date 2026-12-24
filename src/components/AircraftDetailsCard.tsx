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
      <div className="flex items-center gap-2 rounded-xl border border-slate-800/80 bg-slate-900/50 px-3 py-2.5 text-xs text-slate-400">
        <Camera className="h-3.5 w-3.5 animate-pulse text-sky-400" />
        <span>Loading aircraft photo & details…</span>
      </div>
    );
  }

  if (!enrichment) {
    return (
      <p className="rounded-xl border border-slate-800/70 bg-slate-900/40 px-3 py-2 text-xs text-slate-400">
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
      <p className="rounded-xl border border-slate-800/70 bg-slate-900/40 px-3 py-2 text-xs text-slate-400">
        No additional aircraft details found.
      </p>
    );
  }

  return (
    <div className="overflow-hidden rounded-xl border border-slate-800/85 bg-slate-900/65">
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
          <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-gradient-to-t from-slate-950/90 via-slate-950/60 to-transparent px-2.5 pt-5 pb-1.5 text-[10px] text-slate-200">
            <span className="truncate">
              Photo: {enrichment.photo.photographer} / Planespotters.net
            </span>
            <ExternalLink className="h-3 w-3 shrink-0 opacity-80" />
          </div>
        </a>
      )}

      {hasMeta && (
        <div className="flex flex-col gap-0.5 px-3 py-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-medium text-slate-200">
              {enrichment.typeName || enrichment.icaoType || aircraftFallback || "Aircraft"}
              {enrichment.registration ? ` · ${enrichment.registration}` : ""}
            </span>
            {enrichment.route && (
              <span className="shrink-0 rounded bg-sky-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-300">
                {enrichment.route.originIata || enrichment.route.originIcao} →{" "}
                {enrichment.route.destIata || enrichment.route.destIcao}
              </span>
            )}
          </div>
          {enrichment.owner && (
            <span className="truncate text-[11px] text-slate-400">{enrichment.owner}</span>
          )}
        </div>
      )}
    </div>
  );
}
