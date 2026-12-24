import { NextRequest, NextResponse } from "next/server";
import { isKnownGate } from "@/lib/cphTransfer";
import { getCphTransferInfo } from "@/lib/cphTransferService";
import type { SchengenCrossing } from "@/lib/types";

export const dynamic = "force-dynamic";

const VALID_SCHENGEN_CROSSINGS = new Set<SchengenCrossing>([
  "none",
  "entering",
  "exiting",
]);

export async function GET(request: NextRequest) {
  const fromGate = (request.nextUrl.searchParams.get("fromGate") ?? "").trim();
  const toGate = (request.nextUrl.searchParams.get("toGate") ?? "").trim();
  const schengenParam = (
    request.nextUrl.searchParams.get("schengenCrossing") ?? "none"
  )
    .trim()
    .toLowerCase();
  const forceRefresh = request.nextUrl.searchParams.get("refresh") === "1";

  if (fromGate.length > 20 || toGate.length > 20) {
    return NextResponse.json(
      { error: "Gate parameters must be 20 characters or fewer." },
      { status: 400 }
    );
  }

  if (!isKnownGate(fromGate) || !isKnownGate(toGate)) {
    return NextResponse.json(
      { error: "Both fromGate and toGate must be known gate identifiers." },
      { status: 400 }
    );
  }

  if (!VALID_SCHENGEN_CROSSINGS.has(schengenParam as SchengenCrossing)) {
    return NextResponse.json(
      {
        error:
          "Invalid schengenCrossing value. Expected one of: none, entering, exiting.",
      },
      { status: 400 }
    );
  }

  const info = await getCphTransferInfo({
    fromGate,
    toGate,
    schengenCrossing: schengenParam as SchengenCrossing,
    forceRefresh,
  });

  return NextResponse.json(info, {
    headers: { "Cache-Control": "no-store" },
  });
}
