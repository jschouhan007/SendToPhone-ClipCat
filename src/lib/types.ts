export interface ClipManifest {
  id: string;
  title: string;
  caption: string;
  videoUrl: string;
  videoPathname: string;
  manifestPathname: string;
  sizeBytes: number;
  sha256: string;
  createdAt: string;
  expiresAt: string;
  daysLeft: number;
}

export interface StorageSummary {
  usedBytes: number;
  limitBytes: number;
  guardBytes: number;
  clipCount: number;
  blobCount: number;
  clips: ClipManifest[];
}
