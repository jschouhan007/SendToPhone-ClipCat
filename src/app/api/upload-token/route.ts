import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { NextResponse } from "next/server";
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

  let body: HandleUploadBody;
  try {
    body = (await req.json()) as HandleUploadBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400, headers: cors });
  }

  // Enforce UPLOAD_SECRET on client token requests (Vercel's own completion webhook
  // omits x-upload-secret and is verified by handleUpload's signature check).
  if (body.type !== "blob.upload-completed" && !isAuthorizedUploader(req)) {
    return NextResponse.json({ error: "Unauthorized uploader" }, { status: 401, headers: cors });
  }

  try {
    const jsonResponse = await handleUpload({
      body,
      request: req,
      onBeforeGenerateToken: async (pathname) => {
        if (!/^clips\/[a-zA-Z0-9_-]+\.mp4$/.test(pathname)) {
          throw new Error("Invalid clip pathname; expected clips/<id>.mp4");
        }
        return {
          allowedContentTypes: ["video/mp4"],
          addRandomSuffix: true,
          maximumSizeInBytes: 1024 * 1024 * 1024, // bounded by 1 GB Hobby store limit
        };
      },
      onUploadCompleted: async ({ blob }) => {
        console.log("[upload-token] Blob uploaded directly:", blob.pathname);
      },
    });

    return NextResponse.json(jsonResponse, { headers: cors });
  } catch (error) {
    return NextResponse.json(
      { error: (error as Error).message || "Token generation failed" },
      { status: 400, headers: cors }
    );
  }
}
