import { NextResponse } from "next/server";
import {
  computeStorageSummary,
  deleteOldestClipsToFit,
  getClipTtlDays,
} from "@/lib/blob-helpers";
import {
  buildCorsHeaders,
  isAllowedCorsOrigin,
  isAuthorizedUploader,
} from "@/lib/security";
import { isSessionAuthenticated } from "@/lib/session";

export async function OPTIONS(req: Request) {
  if (!isAllowedCorsOrigin(req)) {
    return new NextResponse(null, { status: 403 });
  }
  return new NextResponse(null, { status: 204, headers: buildCorsHeaders(req) });
}

export async function GET(req: Request) {
  const cors = buildCorsHeaders(req);
  if (!isAllowedCorsOrigin(req)) {
    return NextResponse.json({ error: "Origin not allowed" }, { status: 403, headers: cors });
  }
  if (!isAuthorizedUploader(req) && !isSessionAuthenticated()) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: cors });
  }

  try {
    const summary = await computeStorageSummary();
    return NextResponse.json(
      {
        usedBytes: summary.usedBytes,
        limitBytes: summary.limitBytes,
        guardBytes: summary.guardBytes,
        clipCount: summary.clipCount,
        blobCount: summary.blobCount,
        ttlDays: getClipTtlDays(),
        oldestClips: [...summary.clips].reverse().slice(0, 10).map((c) => ({
          id: c.id,
          title: c.title,
          sizeBytes: c.sizeBytes,
          createdAt: c.createdAt,
        })),
      },
      { headers: cors }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Storage check failed" },
      { status: 500, headers: cors }
    );
  }
}

export async function POST(req: Request) {
  const cors = buildCorsHeaders(req);
  if (!isAllowedCorsOrigin(req)) {
    return NextResponse.json({ error: "Origin not allowed" }, { status: 403, headers: cors });
  }
  if (!isAuthorizedUploader(req) && !isSessionAuthenticated()) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: cors });
  }

  try {
    const body = (await req.json()) as { incomingBytes?: number };
    const incomingBytes = Math.max(0, Number(body.incomingBytes || 0));
    const result = await deleteOldestClipsToFit(incomingBytes);
    return NextResponse.json(result, { headers: cors });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Cleanup failed" },
      { status: 500, headers: cors }
    );
  }
}
