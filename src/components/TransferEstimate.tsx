import { useState } from "react";
import type { ComputedLeg, ConnectionAssessment, CphTransferInfo } from "@/lib/types";

export default function TransferEstimate({ connection, outbound, cph, nowMs }: {
  connection: ConnectionAssessment;
  outbound: ComputedLeg;
  cph: CphTransferInfo | null;
  nowMs: number;
}) {
  const [allowance, setAllowance] = useState("");
  if (connection.airportChange || ["cancelled", "at_risk"].includes(connection.riskLevel) ||
      !["scheduled", "boarding", "delayed"].includes(outbound.status)) return null;

  const gates = connection.airportIata === "CPH" && cph?.fromGate === connection.fromGate &&
    cph.toGate === connection.toGate ? cph : null;
  const walk = gates?.walkMinutes;
  const passport = gates?.requiresPassportControl
    ? gates.passportControl.stale ? null : gates.passportControl.maxMinutes
    : 0;
  const minutes = /^\d{1,3}$/.test(allowance) ? Number(allowance) : null;
  // A delayed departure does not guarantee the airline has extended boarding.
  const departure = Math.min(Date.parse(outbound.scheduledDepartureUtc), Date.parse(outbound.estimatedDepartureUtc));
  const untilGate = minutes === null ? null : Math.floor((departure - nowMs) / 60000) - minutes;
  const available = Math.min(connection.effectiveBufferMinutes -
    Math.ceil((Date.parse(outbound.estimatedDepartureUtc) - departure) / 60000),
    Math.floor((departure - nowMs) / 60000));
  return (
    <details className="mt-3 border-t border-current/15 pt-3 text-xs">
      <summary className="cursor-pointer font-semibold">Estimate time to gate closure</summary>
      <label className="mt-3 flex items-center gap-2">
        Airline gate closure (minutes before departure)
        <input type="number" min="0" max="999" className="w-16 rounded border p-1"
          value={allowance} onChange={e => setAllowance(e.target.value)} />
      </label>
      {untilGate !== null && (
        <p className="mt-2" aria-live="polite">
          Estimated gate deadline in {untilGate} min.
          {walk != null && passport != null && minutes !== null
            ? ` Estimated spare time: ${available - minutes - walk - passport} min after ${walk} min walking and ${passport} min passport allowance.`
            : " Walking or passport times unavailable."}
        </p>
      )}
      <p className="mt-1">Uses the earlier scheduled or estimated departure. Excludes security and deplaning. Verify boarding time with the airline.</p>
    </details>
  );
}
