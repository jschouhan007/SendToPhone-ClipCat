import { NextResponse } from "next/server";
import { computeStorageSummary, getClipTtlDays } from "@/lib/blob-helpers";
import { isSessionAuthenticated } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!isSessionAuthenticated()) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const summary = await computeStorageSummary();
    return NextResponse.json({
      usedBytes: summary.usedBytes,
      limitBytes: summary.limitBytes,
      guardBytes: summary.guardBytes,
      ttlDays: getClipTtlDays(),
      clips: summary.clips,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to list clips" },
      { status: 500 }
    );
  }
}
