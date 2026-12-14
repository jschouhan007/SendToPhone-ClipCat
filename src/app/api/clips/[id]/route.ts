import { NextResponse } from "next/server";
import { deleteClipPair } from "@/lib/blob-helpers";
import { isSessionAuthenticated } from "@/lib/session";

export async function DELETE(
  _req: Request,
  context: { params: { id: string } }
) {
  if (!isSessionAuthenticated()) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const clipId = (context.params.id || "").trim();
  if (!/^[a-zA-Z0-9_-]{3,80}$/.test(clipId)) {
    return NextResponse.json({ error: "Invalid clip id" }, { status: 400 });
  }

  try {
    const res = await deleteClipPair(clipId);
    return NextResponse.json({ deleted: true, id: clipId, ...res });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete clip" },
      { status: 500 }
    );
  }
}
