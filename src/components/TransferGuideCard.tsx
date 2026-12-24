"use client";

import {
  Briefcase,
  Check,
  ExternalLink,
  Footprints,
  ShieldCheck,
  Stamp,
} from "lucide-react";
import { formatMinutesCompact } from "@/lib/connectionRisk";
import { getTransferGuide } from "@/lib/transferGuides";
import type { ConnectionAssessment, ConnectionRiskLevel } from "@/lib/types";

interface TransferGuideCardProps {
  connection: ConnectionAssessment;
  checkedStepIds: string[];
  onToggleStep: (stepId: string) => void;
}

const RISK_BORDER: Record<ConnectionRiskLevel, string> = {
  safe: "border-emerald-500/30 bg-emerald-950/15",
  tight: "border-amber-500/35 bg-amber-950/20",
  at_risk: "border-orange-500/40 bg-orange-950/25",
  missed: "border-rose-500/40 bg-rose-950/25",
  cancelled: "border-rose-500/40 bg-rose-950/30",
};

const RISK_BADGE: Record<ConnectionRiskLevel, string> = {
  safe: "border-emerald-500/30 bg-emerald-500/15 text-emerald-300",
  tight: "border-amber-500/30 bg-amber-500/15 text-amber-300",
  at_risk: "border-orange-500/35 bg-orange-500/20 text-orange-300",
  missed: "border-rose-500/35 bg-rose-500/20 text-rose-300",
  cancelled: "border-rose-500/40 bg-rose-500/25 text-rose-200",
};

export default function TransferGuideCard({
  connection,
  checkedStepIds,
  onToggleStep,
}: TransferGuideCardProps) {
  const guide = getTransferGuide(connection);
  const checkedSet = new Set(checkedStepIds);
  const completedCount = guide.steps.filter((s) => checkedSet.has(s.id)).length;

  return (
    <div
      className={`rounded-2xl border p-4 shadow-md ${RISK_BORDER[connection.riskLevel]}`}
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-white">{guide.hubName}</h3>
            <span className="rounded-md bg-slate-800/90 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-sky-300 uppercase">
              {guide.directionLabel}
            </span>
          </div>
          {!connection.airportChange && (
            <p className="mt-0.5 text-xs text-slate-400">
              {connection.fromTerminal !== "Terminal TBD" ||
              connection.toTerminal !== "Terminal TBD"
                ? `${connection.fromTerminal} → ${connection.toTerminal} · `
                : ""}
              Gate {connection.fromGate} → {connection.toGate}
            </p>
          )}
        </div>

        <span
          className={`rounded-lg border px-2 py-1 text-xs font-bold tabular-nums ${
            RISK_BADGE[connection.riskLevel]
          }`}
        >
          {formatMinutesCompact(connection.effectiveBufferMinutes)} layover
        </span>
      </div>

      {/* Quick Glance Pills */}
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <SummaryPill
          icon={<Stamp className="h-3.5 w-3.5 shrink-0" />}
          label={guide.passportBadge}
          tone={guide.isUrgentPassport ? "amber" : "neutral"}
        />
        <SummaryPill
          icon={<Footprints className="h-3.5 w-3.5 shrink-0" />}
          label={guide.walkTime}
          tone="neutral"
        />
        <SummaryPill
          icon={<ShieldCheck className="h-3.5 w-3.5 shrink-0" />}
          label={guide.securityBadge}
          tone={guide.isSecurityRequired ? "amber" : "neutral"}
        />
        <SummaryPill
          icon={<Briefcase className="h-3.5 w-3.5 shrink-0" />}
          label={guide.bagBadge}
          tone={connection.separateTickets || connection.airportChange ? "amber" : "neutral"}
        />
      </div>

      {/* Focused Actionable Checklist */}
      <div className="mt-3.5 flex flex-col gap-2">
        <div className="flex items-center justify-between text-[11px] font-medium text-slate-400">
          <span className="tracking-wider uppercase">Transfer checklist</span>
          <span className="tabular-nums">
            {completedCount}/{guide.steps.length} done
          </span>
        </div>

        {guide.steps.map((step) => {
          const checked = checkedSet.has(step.id);
          return (
            <button
              key={step.id}
              type="button"
              onClick={() => onToggleStep(step.id)}
              aria-pressed={checked}
              className={`flex w-full items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition ${
                checked
                  ? "border-emerald-500/30 bg-emerald-950/20 opacity-75"
                  : step.emphasis === "warning"
                    ? "border-amber-500/30 bg-slate-950/60 hover:border-amber-400/50"
                    : "border-slate-800/80 bg-slate-950/50 hover:border-slate-700"
              }`}
            >
              <span
                className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${
                  checked
                    ? "border-emerald-400 bg-emerald-500 text-slate-950"
                    : "border-slate-600 bg-slate-900"
                }`}
              >
                {checked && <Check className="h-3 w-3 stroke-[3]" />}
              </span>
              <span className="min-w-0 flex-1">
                <span
                  className={`block text-xs font-semibold ${
                    checked ? "text-slate-400 line-through" : "text-slate-100"
                  }`}
                >
                  {step.title}
                </span>
                <span className="mt-0.5 block text-[11px] leading-relaxed text-slate-400">
                  {step.detail}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      {guide.officialUrl && (
        <div className="mt-3 flex justify-end">
          <a
            href={guide.officialUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-400 transition hover:text-sky-300"
          >
            {guide.officialLabel ?? "Airport transfer guide"}
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      )}
    </div>
  );
}

function SummaryPill({
  icon,
  label,
  tone,
}: {
  icon: React.ReactNode;
  label: string;
  tone: "amber" | "neutral";
}) {
  return (
    <div
      className={`flex items-center gap-1.5 rounded-lg border px-2 py-1.5 text-[11px] font-medium leading-tight ${
        tone === "amber"
          ? "border-amber-500/35 bg-amber-500/10 text-amber-200"
          : "border-slate-800 bg-slate-900/70 text-slate-300"
      }`}
    >
      {icon}
      <span className="min-w-0 truncate">{label}</span>
    </div>
  );
}
