import { NextResponse } from "next/server";
import { saveClipManifest } from "@/lib/blob-helpers";
import {
  buildCorsHeaders,
  isAllowedCorsOrigin,
  isAuthorizedUploader,
} from "@/lib/security";

export async function OPTIONS(req: Request) {
  if (!isAllowedCorsOrigin(req)) {
    return new NextResponse(null, { status: 403 });
  }
  return new NextResponse(null, { status: 204, headers: buildCorsHeaders(req) });
}

export async function POST(req: Request) {
  const cors = buildCorsHeaders(req);
  if (!isAllowedCorsOrigin(req)) {
    return NextResponse.json({ error: "Origin not allowed" }, { status: 403, headers: cors });
  }
  if (!isAuthorizedUploader(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: cors });
  }

  try {
    const body = (await req.json()) as {
      id?: string;
      title?: string;
      caption?: string;
      videoUrl?: string;
      videoPathname?: string;
      sizeBytes?: number;
      sha256?: string;
      createdAt?: string;
    };

    const id = (body.id || "").trim();
    if (!/^[a-zA-Z0-9_-]{3,80}$/.test(id)) {
      return NextResponse.json({ error: "Invalid clip id" }, { status: 400, headers: cors });
    }
    if (!body.videoUrl || !body.videoPathname) {
      return NextResponse.json({ error: "Missing videoUrl or videoPathname" }, { status: 400, headers: cors });
    }

    const record = await saveClipManifest({
      id,
      title: String(body.title || `Clip ${id}`).slice(0, 160),
      caption: String(body.caption || "").slice(0, 2200),
      videoUrl: String(body.videoUrl),
      videoPathname: String(body.videoPathname),
      sizeBytes: Math.max(0, Number(body.sizeBytes || 0)),
      sha256: String(body.sha256 || ""),
      createdAt: body.createdAt,
    });

    return NextResponse.json({ clip: record }, { status: 201, headers: cors });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save manifest" },
      { status: 500, headers: cors }
    );
  }
}
