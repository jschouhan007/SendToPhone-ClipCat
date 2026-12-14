import { NextResponse } from "next/server";
import { purgeExpiredClips } from "@/lib/blob-helpers";
import { verifyCronAuth } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!verifyCronAuth(req)) {
    return NextResponse.json({ error: "Unauthorized cron request" }, { status: 401 });
  }

  try {
    const res = await purgeExpiredClips();
    console.log(
      `[cron/cleanup] Deleted ${res.deletedFiles} files across ${res.deletedIds.length} clip(s) (TTL=${res.ttlDays}d, cutoff=${res.cutoffIso}, inspected=${res.inspectedBlobs})`
    );
    return NextResponse.json({ ok: true, ...res });
  } catch (err) {
    console.error("[cron/cleanup] Error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Cleanup cron failed" },
      { status: 500 }
    );
  }
}
