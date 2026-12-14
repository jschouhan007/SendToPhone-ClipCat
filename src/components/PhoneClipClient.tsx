"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  Clock,
  Copy,
  Download,
  Film,
  HardDrive,
  Loader2,
  Lock,
  LogOut,
  RefreshCw,
  Share2,
  ShieldCheck,
  ShieldAlert,
  Smartphone,
  Trash2,
} from "lucide-react";
import type { ClipManifest } from "@/lib/types";

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  if (mb >= 10) return `${mb.toFixed(1)} MB`;
  return `${mb.toFixed(2)} MB`;
}

async function computeSha256Hex(buffer: ArrayBuffer): Promise<string> {
  const hashBuf = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

interface PreparedClipState {
  status: "idle" | "downloading" | "ready" | "error";
  progressPct: number;
  receivedBytes: number;
  totalBytes: number;
  objectUrl?: string;
  file?: File;
  canWebShare: boolean;
  shaMatch?: "matched" | "mismatch" | "missing_expected";
  computedSha256?: string;
  error?: string;
}

export function PhoneClipClient({ initialAuthenticated }: { initialAuthenticated: boolean }) {
  const [authenticated, setAuthenticated] = useState(initialAuthenticated);
  const [passcode, setPasscode] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);

  const [clips, setClips] = useState<ClipManifest[]>([]);
  const [usedBytes, setUsedBytes] = useState(0);
  const [limitBytes, setLimitBytes] = useState(1024 * 1024 * 1024);
  const [ttlDays, setTtlDays] = useState(7);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [prepared, setPrepared] = useState<Record<string, PreparedClipState>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [shareNote, setShareNote] = useState<Record<string, string>>({});

  const objectUrlsRef = useRef<string[]>([]);

  useEffect(() => {
    return () => {
      objectUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  const loadClips = useCallback(async () => {
    setLoadingList(true);
    setListError(null);
    try {
      const res = await fetch("/api/clips", { cache: "no-store" });
      if (res.status === 401) {
        setAuthenticated(false);
        return;
      }
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(j.error || `Failed (${res.status})`);
      }
      const data = (await res.json()) as {
        usedBytes: number;
        limitBytes: number;
        ttlDays: number;
        clips: ClipManifest[];
      };
      setClips(data.clips || []);
      setUsedBytes(data.usedBytes || 0);
      setLimitBytes(data.limitBytes || 1024 * 1024 * 1024);
      setTtlDays(data.ttlDays || 7);
    } catch (err) {
      setListError(err instanceof Error ? err.message : "Could not load clips");
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    if (authenticated) {
      loadClips();
    }
  }, [authenticated, loadClips]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passcode.trim()) return;
    setUnlocking(true);
    setAuthError(null);
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passcode }),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(j.error || "Wrong passcode");
      }
      setPasscode("");
      setAuthenticated(true);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Unlock failed");
    } finally {
      setUnlocking(false);
    }
  };

  const handleLock = async () => {
    await fetch("/api/auth", { method: "DELETE" }).catch(() => {});
    setAuthenticated(false);
    setClips([]);
  };

  const handleOpenAndFetchClip = async (clip: ClipManifest) => {
    setExpandedId(clip.id);
    const existing = prepared[clip.id];
    if (existing && (existing.status === "ready" || existing.status === "downloading")) {
      return;
    }

    setPrepared((prev) => ({
      ...prev,
      [clip.id]: {
        status: "downloading",
        progressPct: 0,
        receivedBytes: 0,
        totalBytes: clip.sizeBytes || 0,
        canWebShare: false,
      },
    }));

    try {
      const response = await fetch(clip.videoUrl, { cache: "no-store" });
      if (!response.ok) {
        throw new Error(`Video download failed (${response.status})`);
      }

      const contentLength =
        Number(response.headers.get("content-length") || "0") || clip.sizeBytes || 0;
      let bytesBuffer: ArrayBuffer;

      if (response.body) {
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let received = 0;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            received += value.byteLength;
            const pct =
              contentLength > 0
                ? Math.min(99, Math.round((received / contentLength) * 100))
                : 0;
            setPrepared((prev) => ({
              ...prev,
              [clip.id]: {
                ...(prev[clip.id] || { canWebShare: false }),
                status: "downloading",
                progressPct: pct,
                receivedBytes: received,
                totalBytes: contentLength || received,
              },
            }));
          }
        }
        const merged = new Uint8Array(received);
        let offset = 0;
        for (const c of chunks) {
          merged.set(c, offset);
          offset += c.byteLength;
        }
        bytesBuffer = merged.buffer;
      } else {
        bytesBuffer = await response.arrayBuffer();
      }

      const computedSha256 = await computeSha256Hex(bytesBuffer);
      const shaMatch = !clip.sha256
        ? "missing_expected"
        : computedSha256.toLowerCase() === clip.sha256.toLowerCase()
        ? "matched"
        : "mismatch";

      const blob = new Blob([bytesBuffer], { type: "video/mp4" });
      const safeName =
        `${(clip.title || clip.id).replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 48)}.mp4`;
      const file = new File([blob], safeName, { type: "video/mp4" });
      const objectUrl = URL.createObjectURL(blob);
      objectUrlsRef.current.push(objectUrl);

      let canWebShare = false;
      try {
        canWebShare =
          typeof navigator !== "undefined" &&
          typeof navigator.canShare === "function" &&
          navigator.canShare({ files: [file] });
      } catch {
        canWebShare = false;
      }

      setPrepared((prev) => ({
        ...prev,
        [clip.id]: {
          status: "ready",
          progressPct: 100,
          receivedBytes: bytesBuffer.byteLength,
          totalBytes: bytesBuffer.byteLength,
          objectUrl,
          file,
          canWebShare,
          shaMatch,
          computedSha256,
        },
      }));
    } catch (err) {
      setPrepared((prev) => ({
        ...prev,
        [clip.id]: {
          status: "error",
          progressPct: 0,
          receivedBytes: 0,
          totalBytes: clip.sizeBytes || 0,
          canWebShare: false,
          error: err instanceof Error ? err.message : "Download failed",
        },
      }));
    }
  };

  const handleShareClip = async (clip: ClipManifest) => {
    const item = prepared[clip.id];
    if (!item?.file) return;

    try {
      if (!navigator.canShare || !navigator.canShare({ files: [item.file] })) {
        setShareNote((prev) => ({
          ...prev,
          [clip.id]: "Browser does not support file sharing — use Download below.",
        }));
        return;
      }
      // Copy caption convenience: Android Instagram strips share text on some builds
      if (clip.caption && navigator.clipboard) {
        navigator.clipboard.writeText(clip.caption).catch(() => {});
      }
      await navigator.share({
        files: [item.file],
        title: clip.title,
        text: clip.caption || undefined,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Share canceled";
      if (!msg.toLowerCase().includes("abort") && !msg.toLowerCase().includes("cancel")) {
        setShareNote((prev) => ({ ...prev, [clip.id]: msg }));
      }
    }
  };

  const handleCopyCaption = async (clip: ClipManifest) => {
    if (!clip.caption) return;
    try {
      await navigator.clipboard.writeText(clip.caption);
      setCopiedId(clip.id);
      setTimeout(() => setCopiedId((cur) => (cur === clip.id ? null : cur)), 1800);
    } catch {
      // ignore
    }
  };

  const handleDeleteClip = async (clip: ClipManifest) => {
    if (!confirm(`Delete "${clip.title}" from cloud storage now? Your PC copy is untouched.`)) {
      return;
    }
    setDeletingId(clip.id);
    try {
      const res = await fetch(`/api/clips/${encodeURIComponent(clip.id)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(j.error || "Delete failed");
      }
      setClips((prev) => prev.filter((c) => c.id !== clip.id));
      setUsedBytes((prev) => Math.max(0, prev - clip.sizeBytes));
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to delete clip");
    } finally {
      setDeletingId(null);
    }
  };

  if (!authenticated) {
    return (
      <main className="min-h-screen flex items-center justify-center p-5">
        <form
          onSubmit={handleUnlock}
          className="w-full max-w-sm rounded-3xl border border-[#22292d] bg-[#111517] p-6 space-y-5 shadow-2xl"
        >
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-[#182214] border border-[#c1fb79]/40 flex items-center justify-center text-[#c1fb79]">
              <Smartphone className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight">SendToPhone</h1>
              <p className="text-xs text-zinc-400">Personal Reel Share Inbox</p>
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-medium text-zinc-300 flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-[#c1fb79]" />
              Enter Passcode
            </label>
            <input
              type="password"
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="Passcode"
              autoFocus
              className="w-full rounded-xl bg-[#090b0c] border border-[#2a3237] px-3.5 py-2.5 text-sm outline-none focus:border-[#c1fb79]"
            />
          </div>

          {authError && (
            <p className="text-xs text-red-400 bg-red-950/40 border border-red-900/60 rounded-lg px-3 py-2">
              {authError}
            </p>
          )}

          <button
            type="submit"
            disabled={unlocking || !passcode.trim()}
            className="w-full rounded-xl bg-[#c1fb79] text-[#090b0c] font-bold py-2.5 text-sm flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {unlocking ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
            Unlock Clips
          </button>
        </form>
      </main>
    );
  }

  const usedPct = Math.min(100, Math.round((usedBytes / Math.max(1, limitBytes)) * 100));
  const nearLimit = usedBytes >= 900 * 1024 * 1024;

  return (
    <main className="max-w-lg mx-auto px-4 py-5 pb-16 space-y-4">
      {/* Top Bar */}
      <header className="rounded-2xl border border-[#22292d] bg-[#111517] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#182214] border border-[#c1fb79]/35 flex items-center justify-center text-[#c1fb79]">
              <Smartphone className="w-4 h-4" />
            </div>
            <div>
              <h1 className="text-base font-bold leading-tight">SendToPhone</h1>
              <p className="text-[11px] text-zinc-400">
                Auto-deletes after {ttlDays} days · Byte-identical MP4
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={loadClips}
              disabled={loadingList}
              className="p-2 rounded-xl bg-[#090b0c] border border-[#22292d] text-zinc-300 hover:border-[#c1fb79]/50"
              title="Refresh clips"
            >
              <RefreshCw className={`w-4 h-4 ${loadingList ? "animate-spin text-[#c1fb79]" : ""}`} />
            </button>
            <button
              type="button"
              onClick={handleLock}
              className="p-2 rounded-xl bg-[#090b0c] border border-[#22292d] text-zinc-400 hover:text-white"
              title="Lock"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Storage Meter */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-mono">
            <span className="flex items-center gap-1.5 text-zinc-300">
              <HardDrive className="w-3.5 h-3.5 text-[#c1fb79]" />
              Storage Used: {formatBytes(usedBytes)} / {formatBytes(limitBytes)}
            </span>
            <span className={nearLimit ? "text-amber-400 font-bold" : "text-zinc-400"}>
              {usedPct}% ({clips.length} clip{clips.length === 1 ? "" : "s"})
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-[#090b0c] overflow-hidden border border-[#22292d]">
            <div
              className={`h-full transition-all ${nearLimit ? "bg-amber-400" : "bg-[#c1fb79]"}`}
              style={{ width: `${usedPct}%` }}
            />
          </div>
        </div>
      </header>

      {listError && (
        <div className="rounded-xl border border-red-900/60 bg-red-950/30 p-3 text-xs text-red-300">
          {listError}
        </div>
      )}

      {/* Clips List */}
      {loadingList && clips.length === 0 ? (
        <div className="py-16 text-center text-xs text-zinc-400 space-y-2">
          <Loader2 className="w-6 h-6 animate-spin text-[#c1fb79] mx-auto" />
          <p>Loading your synced reels...</p>
        </div>
      ) : clips.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#2a3237] bg-[#111517]/50 py-14 px-5 text-center space-y-2">
          <Film className="w-7 h-7 text-zinc-500 mx-auto" />
          <p className="text-sm font-semibold">No clips in your inbox yet</p>
          <p className="text-xs text-zinc-400">
            Click <strong>Send to phone</strong> on any rendered clip in ClipCat on your PC.
          </p>
        </div>
      ) : (
        <div className="space-y-3.5">
          {clips.map((clip) => {
            const isOpen = expandedId === clip.id;
            const prep = prepared[clip.id];
            const isReady = prep?.status === "ready";
            const isDownloading = prep?.status === "downloading";

            return (
              <article
                key={clip.id}
                className="rounded-2xl border border-[#22292d] bg-[#111517] p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <h2 className="text-sm font-bold text-white truncate">{clip.title}</h2>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-zinc-400">
                      <span>{formatBytes(clip.sizeBytes)}</span>
                      <span>·</span>
                      <span className="inline-flex items-center gap-1 text-[#c1fb79]">
                        <Clock className="w-3 h-3" />
                        {clip.daysLeft}d left
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleDeleteClip(clip)}
                    disabled={deletingId === clip.id}
                    className="p-2 rounded-xl bg-[#090b0c] border border-[#22292d] text-zinc-400 hover:text-red-400 hover:border-red-900/70 shrink-0"
                    title="Delete now"
                  >
                    {deletingId === clip.id ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Trash2 className="w-4 h-4" />
                    )}
                  </button>
                </div>

                {clip.caption && (
                  <p className="text-xs text-zinc-200 bg-[#090b0c] border border-[#22292d] rounded-xl p-2.5 whitespace-pre-wrap break-words">
                    {clip.caption}
                  </p>
                )}

                {/* Lazy Video Preview & Download Progress (never auto-loaded in list) */}
                {isOpen && isDownloading && (
                  <div className="space-y-1.5 rounded-xl bg-[#090b0c] border border-[#22292d] p-3">
                    <div className="flex items-center justify-between text-[11px] font-mono">
                      <span className="text-zinc-300 flex items-center gap-1.5">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#c1fb79]" />
                        Downloading original MP4...
                      </span>
                      <span className="text-[#c1fb79] font-bold">{prep.progressPct}%</span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-zinc-900 overflow-hidden">
                      <div
                        className="h-full bg-[#c1fb79] transition-all"
                        style={{ width: `${prep.progressPct}%` }}
                      />
                    </div>
                    <div className="text-[10px] font-mono text-zinc-500">
                      {formatBytes(prep.receivedBytes)} / {formatBytes(prep.totalBytes)}
                    </div>
                  </div>
                )}

                {isOpen && prep?.status === "error" && (
                  <div className="rounded-xl border border-red-900/60 bg-red-950/30 p-3 text-xs text-red-300">
                    {prep.error}
                  </div>
                )}

                {isOpen && isReady && prep.objectUrl && (
                  <div className="space-y-2.5">
                    <div className="rounded-xl overflow-hidden bg-black border border-[#22292d] aspect-[9/16] max-h-[340px] mx-auto">
                      <video
                        src={prep.objectUrl}
                        controls
                        playsInline
                        className="w-full h-full object-contain"
                      />
                    </div>

                    {prep.shaMatch === "matched" && (
                      <div className="flex items-center gap-1.5 text-[11px] font-mono text-[#c1fb79] bg-[#182214] border border-[#c1fb79]/30 rounded-lg px-2.5 py-1.5">
                        <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                        <span>SHA-256 Verified Byte-Identical ({prep.computedSha256?.slice(0, 12)}…)</span>
                      </div>
                    )}
                    {prep.shaMatch === "mismatch" && (
                      <div className="flex items-center gap-1.5 text-[11px] font-mono text-red-300 bg-red-950/40 border border-red-900 rounded-lg px-2.5 py-1.5">
                        <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                        <span>SHA-256 mismatch! Re-download before posting.</span>
                      </div>
                    )}
                  </div>
                )}

                {shareNote[clip.id] && (
                  <p className="text-[11px] text-amber-300">{shareNote[clip.id]}</p>
                )}

                {/* Action Row */}
                <div className="grid grid-cols-2 gap-2 pt-1">
                  {!isReady ? (
                    <button
                      type="button"
                      onClick={() => handleOpenAndFetchClip(clip)}
                      disabled={isDownloading}
                      className="col-span-2 rounded-xl bg-[#c1fb79] text-[#090b0c] font-bold py-2.5 px-3 text-xs flex items-center justify-center gap-1.5 disabled:opacity-60"
                    >
                      {isDownloading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Share2 className="w-3.5 h-3.5" />
                      )}
                      {isDownloading ? `Fetching (${prep?.progressPct || 0}%)...` : "Open & Prepare to Share"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleShareClip(clip)}
                      disabled={!prep.canWebShare}
                      className="col-span-2 rounded-xl bg-[#c1fb79] text-[#090b0c] font-bold py-2.5 px-3 text-xs flex items-center justify-center gap-1.5 disabled:opacity-45"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      {prep.canWebShare
                        ? "Share to Instagram"
                        : "Web Share Unsupported (Use Download)"}
                    </button>
                  )}

                  {clip.caption && (
                    <button
                      type="button"
                      onClick={() => handleCopyCaption(clip)}
                      className="rounded-xl bg-[#090b0c] border border-[#22292d] py-2 px-3 text-xs font-medium text-zinc-200 flex items-center justify-center gap-1.5 hover:border-[#c1fb79]/50"
                    >
                      {copiedId === clip.id ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[#c1fb79]" /> Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" /> Copy caption
                        </>
                      )}
                    </button>
                  )}

                  <a
                    href={prep?.objectUrl || clip.videoUrl}
                    download={`${(clip.title || clip.id).replace(/[^a-zA-Z0-9_-]+/g, "_")}.mp4`}
                    className={`rounded-xl bg-[#090b0c] border border-[#22292d] py-2 px-3 text-xs font-medium text-zinc-200 flex items-center justify-center gap-1.5 hover:border-[#c1fb79]/50 ${
                      clip.caption ? "" : "col-span-2"
                    }`}
                  >
                    <Download className="w-3.5 h-3.5" /> Download MP4
                  </a>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </main>
  );
}
