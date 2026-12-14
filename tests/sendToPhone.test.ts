import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  computeDaysLeft,
  computeStorageSummary,
  deleteOldestClipsToFit,
  listAllBlobsPaginated,
  purgeExpiredClips,
  STORAGE_GUARD_BYTES,
  type ListedBlobItem,
} from "../src/lib/blob-helpers";
import {
  buildCorsHeaders,
  createSessionToken,
  isAllowedCorsOrigin,
  isAuthorizedUploader,
  verifyCronAuth,
  verifyPasscode,
  verifySessionToken,
} from "../src/lib/security";

const ORIG_ENV = { ...process.env };

afterEach(() => {
  process.env = { ...ORIG_ENV };
});

describe("SendToPhone security helpers", () => {
  it("validates passcode and signs/verifies HMAC session tokens", () => {
    process.env.PWA_PASSCODE = "my-secret-pin";
    process.env.SESSION_SECRET = "super-long-session-signing-secret";

    assert.equal(verifyPasscode("my-secret-pin"), true);
    assert.equal(verifyPasscode("wrong-pin"), false);

    const token = createSessionToken(1_700_000_000_000);
    assert.equal(verifySessionToken(token, 1_700_000_001_000), true);
    assert.equal(verifySessionToken(`${token}tamper`, 1_700_000_001_000), false);
    assert.equal(verifySessionToken(token, 1_800_000_000_000), false);
  });

  it("enforces upload secret, cron secret, and strict localhost CORS origins", () => {
    process.env.UPLOAD_SECRET = "upload-secret-123";
    process.env.CRON_SECRET = "cron-secret-999";
    process.env.ALLOWED_LOCAL_ORIGIN = "http://localhost:3000,http://127.0.0.1:3000";

    const goodReq = new Request("https://pwa.test/api/upload-token", {
      headers: {
        Origin: "http://localhost:3000",
        "x-upload-secret": "upload-secret-123",
      },
    });
    assert.equal(isAuthorizedUploader(goodReq), true);
    assert.equal(isAllowedCorsOrigin(goodReq), true);
    assert.equal(buildCorsHeaders(goodReq)["Access-Control-Allow-Origin"], "http://localhost:3000");

    const evilOriginReq = new Request("https://pwa.test/api/upload-token", {
      headers: {
        Origin: "https://evil.example.com",
        "x-upload-secret": "upload-secret-123",
      },
    });
    assert.equal(isAllowedCorsOrigin(evilOriginReq), false);

    const badSecretReq = new Request("https://pwa.test/api/upload-token", {
      headers: { Origin: "http://localhost:3000", "x-upload-secret": "nope" },
    });
    assert.equal(isAuthorizedUploader(badSecretReq), false);

    const goodCron = new Request("https://pwa.test/api/cron/cleanup", {
      headers: { Authorization: "Bearer cron-secret-999" },
    });
    const badCron = new Request("https://pwa.test/api/cron/cleanup", {
      headers: { Authorization: "Bearer wrong" },
    });
    assert.equal(verifyCronAuth(goodCron), true);
    assert.equal(verifyCronAuth(badCron), false);
  });
});

describe("SendToPhone Blob pagination, storage guard & 7-day cleanup", () => {
  it("paginates blobs across multiple cursors, computes storage, and sorts newest first", async () => {
    const page1: ListedBlobItem[] = [
      {
        url: "https://blob.test/clips/old-abc1234567.mp4",
        pathname: "clips/old-abc1234567.mp4",
        size: 300_000_000,
        uploadedAt: "2026-12-01T00:00:00Z",
      },
      {
        url: "https://blob.test/clips/old.json",
        pathname: "clips/old.json",
        size: 300,
        uploadedAt: "2026-12-01T00:00:05Z",
      },
    ];
    const page2: ListedBlobItem[] = [
      {
        url: "https://blob.test/clips/new-xyz9876543.mp4",
        pathname: "clips/new-xyz9876543.mp4",
        size: 200_000_000,
        uploadedAt: "2026-12-13T00:00:00Z",
      },
      {
        url: "https://blob.test/clips/new.json",
        pathname: "clips/new.json",
        size: 300,
        uploadedAt: "2026-12-13T00:00:05Z",
      },
    ];

    const listFn = async (opts?: { cursor?: string }) => {
      if (!opts?.cursor) {
        return { blobs: page1, cursor: "p2", hasMore: true };
      }
      return { blobs: page2, cursor: undefined, hasMore: false };
    };

    const manifests: Record<string, object> = {
      "https://blob.test/clips/old.json": {
        id: "old",
        title: "Old Clip",
        caption: "Old caption",
        videoUrl: page1[0].url,
        sizeBytes: 300_000_000,
        sha256: "aaaa",
        createdAt: "2026-12-01T00:00:00Z",
      },
      "https://blob.test/clips/new.json": {
        id: "new",
        title: "New Clip",
        caption: "New caption",
        videoUrl: page2[0].url,
        sizeBytes: 200_000_000,
        sha256: "bbbb",
        createdAt: "2026-12-13T00:00:00Z",
      },
    };
    const fetchFn = async (url: string) =>
      new Response(JSON.stringify(manifests[url]), { status: 200 });

    const all = await listAllBlobsPaginated("clips/", listFn);
    assert.equal(all.length, 4);

    const nowMs = Date.parse("2026-12-14T00:00:00Z");
    const summary = await computeStorageSummary({ listFn, fetchFn }, nowMs);
    assert.equal(summary.usedBytes, 500_000_600);
    assert.equal(summary.clips.length, 2);
    assert.equal(summary.clips[0].id, "new");
    assert.equal(summary.clips[1].id, "old");
    assert.equal(computeDaysLeft("2026-12-13T00:00:00Z", 7, nowMs), 6);
  });

  it("purges only clips older than CLIP_TTL_DAYS across paired mp4 + json blobs", async () => {
    process.env.CLIP_TTL_DAYS = "7";
    const deleted: string[] = [];
    const blobs: ListedBlobItem[] = [
      {
        url: "https://blob.test/clips/stale-abcdefghijk.mp4",
        pathname: "clips/stale-abcdefghijk.mp4",
        size: 100,
        uploadedAt: "2026-12-01T00:00:00Z",
      },
      {
        url: "https://blob.test/clips/stale.json",
        pathname: "clips/stale.json",
        size: 50,
        uploadedAt: "2026-12-01T00:00:02Z",
      },
      {
        url: "https://blob.test/clips/fresh-lmnopqrstuv.mp4",
        pathname: "clips/fresh-lmnopqrstuv.mp4",
        size: 100,
        uploadedAt: "2026-12-12T00:00:00Z",
      },
      {
        url: "https://blob.test/clips/fresh.json",
        pathname: "clips/fresh.json",
        size: 50,
        uploadedAt: "2026-12-12T00:00:02Z",
      },
    ];

    const res = await purgeExpiredClips(
      {
        listFn: async () => ({ blobs, hasMore: false }),
        delFn: async (targets) => {
          deleted.push(...(Array.isArray(targets) ? targets : [targets]));
        },
      },
      Date.parse("2026-12-14T00:00:00Z")
    );

    assert.equal(res.deletedFiles, 2);
    assert.deepEqual(res.deletedIds, ["stale"]);
    assert.deepEqual(deleted.sort(), [
      "https://blob.test/clips/stale-abcdefghijk.mp4",
      "https://blob.test/clips/stale.json",
    ]);
  });

  it("deletes oldest clips until incoming clip fits within 900 MB guard", async () => {
    const deleted: string[] = [];
    const blobs: ListedBlobItem[] = [
      {
        url: "https://blob.test/clips/oldest-aaaaaaaaaa.mp4",
        pathname: "clips/oldest-aaaaaaaaaa.mp4",
        size: 600 * 1024 * 1024,
        uploadedAt: "2026-12-10T00:00:00Z",
      },
      {
        url: "https://blob.test/clips/oldest.json",
        pathname: "clips/oldest.json",
        size: 200,
        uploadedAt: "2026-12-10T00:00:01Z",
      },
      {
        url: "https://blob.test/clips/newer-bbbbbbbbbb.mp4",
        pathname: "clips/newer-bbbbbbbbbb.mp4",
        size: 250 * 1024 * 1024,
        uploadedAt: "2026-12-13T00:00:00Z",
      },
      {
        url: "https://blob.test/clips/newer.json",
        pathname: "clips/newer.json",
        size: 200,
        uploadedAt: "2026-12-13T00:00:01Z",
      },
    ];
    const manifests: Record<string, object> = {
      "https://blob.test/clips/oldest.json": {
        id: "oldest",
        title: "Oldest",
        caption: "",
        videoUrl: blobs[0].url,
        sizeBytes: blobs[0].size,
        createdAt: "2026-12-10T00:00:00Z",
      },
      "https://blob.test/clips/newer.json": {
        id: "newer",
        title: "Newer",
        caption: "",
        videoUrl: blobs[2].url,
        sizeBytes: blobs[2].size,
        createdAt: "2026-12-13T00:00:00Z",
      },
    };

    const incoming = 120 * 1024 * 1024; // 850 + 120 = 970 MB > 900 MB
    assert.ok(850 * 1024 * 1024 + incoming > STORAGE_GUARD_BYTES);

    const res = await deleteOldestClipsToFit(
      incoming,
      {
        listFn: async () => ({ blobs, hasMore: false }),
        fetchFn: async (u) => new Response(JSON.stringify(manifests[u]), { status: 200 }),
        delFn: async (targets) => {
          deleted.push(...(Array.isArray(targets) ? targets : [targets]));
        },
      },
      Date.parse("2026-12-14T00:00:00Z")
    );

    assert.equal(res.deletedClips.length, 1);
    assert.equal(res.deletedClips[0].id, "oldest");
    assert.ok(res.remainingUsedBytes + incoming <= STORAGE_GUARD_BYTES);
    assert.equal(deleted.length, 2);
  });
});
