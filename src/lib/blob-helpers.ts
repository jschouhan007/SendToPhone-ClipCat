import { del, list, put } from "@vercel/blob";
import type { ClipManifest, StorageSummary } from "./types";

export const HOBBY_LIMIT_BYTES = 1024 * 1024 * 1024; // 1 GB
export const STORAGE_GUARD_BYTES = 900 * 1024 * 1024; // 900 MB warning threshold

export interface ListedBlobItem {
  url: string;
  pathname: string;
  size: number;
  uploadedAt: Date | string;
}

export type ListBlobsFn = (opts?: {
  prefix?: string;
  limit?: number;
  cursor?: string;
}) => Promise<{ blobs: ListedBlobItem[]; cursor?: string; hasMore: boolean }>;

export type DelBlobsFn = (urlsOrPathnames: string | string[]) => Promise<void>;
export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export interface BlobDeps {
  listFn?: ListBlobsFn;
  delFn?: DelBlobsFn;
  fetchFn?: FetchFn;
}

export function getClipTtlDays(): number {
  const raw = Number(process.env.CLIP_TTL_DAYS || "7");
  if (!Number.isFinite(raw) || raw <= 0) return 7;
  return raw;
}

export async function listAllBlobsPaginated(
  prefix = "clips/",
  listFn: ListBlobsFn = list as unknown as ListBlobsFn
): Promise<ListedBlobItem[]> {
  const all: ListedBlobItem[] = [];
  let cursor: string | undefined;
  let hasMore = true;

  while (hasMore) {
    const page = await listFn({ prefix, limit: 1000, cursor });
    all.push(...page.blobs);
    hasMore = Boolean(page.hasMore && page.cursor);
    cursor = page.cursor;
  }
  return all;
}

export function computeDaysLeft(createdIso: string, ttlDays: number, nowMs = Date.now()): number {
  const createdMs = Date.parse(createdIso);
  if (!Number.isFinite(createdMs)) return Math.ceil(ttlDays);
  const expiresMs = createdMs + ttlDays * 86_400_000;
  const remDays = Math.ceil((expiresMs - nowMs) / 86_400_000);
  return Math.max(0, remDays);
}

export function extractClipIdFromManifestPath(pathname: string): string | null {
  const m = /^clips\/([^/]+)\.json$/i.exec(pathname);
  return m ? m[1] : null;
}

export function extractClipIdFromVideoPath(pathname: string): string | null {
  const m = /^clips\/(.+?)(?:-[A-Za-z0-9]{10,})?\.mp4$/i.exec(pathname);
  return m ? m[1] : null;
}

export async function listClipManifests(
  deps: BlobDeps = {},
  nowMs = Date.now()
): Promise<{
  blobs: ListedBlobItem[];
  clips: ClipManifest[];
  usedBytes: number;
}> {
  const listFn = deps.listFn || (list as unknown as ListBlobsFn);
  const fetchFn = deps.fetchFn || fetch;
  const ttlDays = getClipTtlDays();

  const blobs = await listAllBlobsPaginated("clips/", listFn);
  const usedBytes = blobs.reduce((sum, b) => sum + Number(b.size || 0), 0);

  const jsonBlobs = blobs.filter((b) => b.pathname.endsWith(".json"));
  const mp4ByClipId = new Map<string, ListedBlobItem>();
  for (const b of blobs) {
    if (b.pathname.endsWith(".mp4")) {
      const cid = extractClipIdFromVideoPath(b.pathname);
      if (cid) mp4ByClipId.set(cid, b);
    }
  }

  const parsedManifests = await Promise.all(
    jsonBlobs.map(async (jb): Promise<ClipManifest | null> => {
      try {
        const res = await fetchFn(jb.url, { cache: "no-store" });
        if (!res.ok) return null;
        const data = (await res.json()) as Partial<ClipManifest>;
        const cid = data.id || extractClipIdFromManifestPath(jb.pathname) || "";
        const matchingMp4 = mp4ByClipId.get(cid);
        const videoUrl = data.videoUrl || matchingMp4?.url || "";
        if (!videoUrl) return null;

        const createdAt =
          data.createdAt || new Date(jb.uploadedAt || nowMs).toISOString();
        const createdMs = Date.parse(createdAt) || nowMs;
        const expiresAt =
          data.expiresAt || new Date(createdMs + ttlDays * 86_400_000).toISOString();

        return {
          id: cid,
          title: String(data.title || `Clip ${cid}`),
          caption: String(data.caption || ""),
          videoUrl,
          videoPathname: data.videoPathname || matchingMp4?.pathname || `clips/${cid}.mp4`,
          manifestPathname: jb.pathname,
          sizeBytes: Number(data.sizeBytes ?? matchingMp4?.size ?? 0),
          sha256: String(data.sha256 || ""),
          createdAt,
          expiresAt,
          daysLeft: computeDaysLeft(createdAt, ttlDays, nowMs),
        };
      } catch {
        return null;
      }
    })
  );

  const clips = parsedManifests
    .filter((c): c is ClipManifest => c !== null)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

  return { blobs, clips, usedBytes };
}

export async function computeStorageSummary(
  deps: BlobDeps = {},
  nowMs = Date.now()
): Promise<StorageSummary> {
  const { blobs, clips, usedBytes } = await listClipManifests(deps, nowMs);
  return {
    usedBytes,
    limitBytes: HOBBY_LIMIT_BYTES,
    guardBytes: STORAGE_GUARD_BYTES,
    clipCount: clips.length,
    blobCount: blobs.length,
    clips,
  };
}

export async function saveClipManifest(payload: {
  id: string;
  title: string;
  caption: string;
  videoUrl: string;
  videoPathname: string;
  sizeBytes: number;
  sha256: string;
  createdAt?: string;
}): Promise<ClipManifest> {
  const ttlDays = getClipTtlDays();
  const createdAt = payload.createdAt || new Date().toISOString();
  const createdMs = Date.parse(createdAt) || Date.now();
  const expiresAt = new Date(createdMs + ttlDays * 86_400_000).toISOString();
  const manifestPathname = `clips/${payload.id}.json`;

  const record: ClipManifest = {
    id: payload.id,
    title: payload.title,
    caption: payload.caption,
    videoUrl: payload.videoUrl,
    videoPathname: payload.videoPathname,
    manifestPathname,
    sizeBytes: payload.sizeBytes,
    sha256: payload.sha256,
    createdAt,
    expiresAt,
    daysLeft: computeDaysLeft(createdAt, ttlDays),
  };

  await put(manifestPathname, JSON.stringify(record, null, 2), {
    access: "public",
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: "application/json",
  });

  return record;
}

export async function deleteClipPair(
  clipId: string,
  deps: BlobDeps = {}
): Promise<{ deletedCount: number; deletedUrls: string[] }> {
  const listFn = deps.listFn || (list as unknown as ListBlobsFn);
  const delFn = deps.delFn || (del as unknown as DelBlobsFn);
  const all = await listAllBlobsPaginated(`clips/${clipId}`, listFn);
  const targets = all.map((b) => b.url);
  if (targets.length > 0) {
    await delFn(targets);
  }
  return { deletedCount: targets.length, deletedUrls: targets };
}

export async function deleteOldestClipsToFit(
  incomingBytes: number,
  deps: BlobDeps = {},
  nowMs = Date.now()
): Promise<{
  deletedClips: { id: string; title: string; freedBytes: number }[];
  deletedFiles: number;
  freedBytes: number;
  remainingUsedBytes: number;
}> {
  const delFn = deps.delFn || (del as unknown as DelBlobsFn);
  const summary = await computeStorageSummary(deps, nowMs);
  let used = summary.usedBytes;
  const oldestFirst = [...summary.clips].reverse();

  const targetsToDelete: string[] = [];
  const deletedClips: { id: string; title: string; freedBytes: number }[] = [];
  let freedBytes = 0;

  for (const clip of oldestFirst) {
    if (used + incomingBytes <= STORAGE_GUARD_BYTES) break;
    targetsToDelete.push(clip.videoUrl);
    const matchingJson = summary.clips.find((c) => c.id === clip.id);
    if (matchingJson) {
      // Find raw manifest blob URL from prefix match via video/manifest pathnames
      targetsToDelete.push(clip.manifestPathname);
    }
    used = Math.max(0, used - clip.sizeBytes);
    freedBytes += clip.sizeBytes;
    deletedClips.push({ id: clip.id, title: clip.title, freedBytes: clip.sizeBytes });
  }

  // Resolve exact manifest URLs if present in full blob list
  if (deletedClips.length > 0) {
    const listFn = deps.listFn || (list as unknown as ListBlobsFn);
    const allBlobs = await listAllBlobsPaginated("clips/", listFn);
    const deleteIds = new Set(deletedClips.map((d) => d.id));
    const exactUrls = allBlobs
      .filter((b) => {
        const jId = extractClipIdFromManifestPath(b.pathname);
        const vId = extractClipIdFromVideoPath(b.pathname);
        return (jId && deleteIds.has(jId)) || (vId && deleteIds.has(vId));
      })
      .map((b) => b.url);

    const uniqueTargets = Array.from(new Set(exactUrls.length > 0 ? exactUrls : targetsToDelete));
    if (uniqueTargets.length > 0) {
      await delFn(uniqueTargets);
    }
    return {
      deletedClips,
      deletedFiles: uniqueTargets.length,
      freedBytes,
      remainingUsedBytes: used,
    };
  }

  return { deletedClips: [], deletedFiles: 0, freedBytes: 0, remainingUsedBytes: used };
}

export async function purgeExpiredClips(
  deps: BlobDeps = {},
  nowMs = Date.now()
): Promise<{
  deletedFiles: number;
  deletedIds: string[];
  inspectedBlobs: number;
  ttlDays: number;
  cutoffIso: string;
}> {
  const listFn = deps.listFn || (list as unknown as ListBlobsFn);
  const delFn = deps.delFn || (del as unknown as DelBlobsFn);
  const ttlDays = getClipTtlDays();
  const cutoffMs = nowMs - ttlDays * 86_400_000;
  const cutoffIso = new Date(cutoffMs).toISOString();

  const blobs = await listAllBlobsPaginated("clips/", listFn);
  const expiredIds = new Set<string>();
  const toDelete = new Set<string>();

  for (const b of blobs) {
    const uploadedMs =
      b.uploadedAt instanceof Date
        ? b.uploadedAt.getTime()
        : Date.parse(String(b.uploadedAt));
    if (Number.isFinite(uploadedMs) && uploadedMs < cutoffMs) {
      toDelete.add(b.url);
      const id = extractClipIdFromManifestPath(b.pathname) || extractClipIdFromVideoPath(b.pathname);
      if (id) expiredIds.add(id);
    }
  }

  // Ensure matching video <-> manifest pairs are always removed together
  if (expiredIds.size > 0) {
    for (const b of blobs) {
      const id = extractClipIdFromManifestPath(b.pathname) || extractClipIdFromVideoPath(b.pathname);
      if (id && expiredIds.has(id)) {
        toDelete.add(b.url);
      }
    }
  }

  const urls = Array.from(toDelete);
  const batchSize = 100;
  for (let i = 0; i < urls.length; i += batchSize) {
    await delFn(urls.slice(i, i + batchSize));
  }

  return {
    deletedFiles: urls.length,
    deletedIds: Array.from(expiredIds),
    inspectedBlobs: blobs.length,
    ttlDays,
    cutoffIso,
  };
}
