export interface StorageEstimateInput {
  usageBytes: number;
  quotaBytes: number;
  persisted: boolean;
  supported: boolean;
}

export interface StorageSummary {
  usageBytes: number;
  quotaBytes: number;
  availableBytes: number;
  percentUsed: number;
  level: 'ok' | 'warning' | 'critical';
  persisted: boolean;
  supported: boolean;
}

export function computeStorageSummary(input: StorageEstimateInput): StorageSummary {
  const usageBytes =
    Number.isFinite(input.usageBytes) && input.usageBytes > 0 ? Math.floor(input.usageBytes) : 0;
  const quotaBytes =
    Number.isFinite(input.quotaBytes) && input.quotaBytes > 0 ? Math.floor(input.quotaBytes) : 0;
  const availableBytes = quotaBytes > 0 ? Math.max(0, quotaBytes - usageBytes) : 0;
  const rawPercent = quotaBytes > 0 ? (usageBytes / quotaBytes) * 100 : 0;
  const percentUsed = Math.min(100, Math.max(0, Math.round(rawPercent * 10) / 10));
  const level: StorageSummary['level'] =
    percentUsed >= 90 ? 'critical' : percentUsed >= 75 ? 'warning' : 'ok';

  return {
    usageBytes,
    quotaBytes,
    availableBytes,
    percentUsed,
    level,
    persisted: Boolean(input.persisted),
    supported: Boolean(input.supported),
  };
}

export function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  const gb = mb / 1024;
  return `${gb >= 100 ? Math.round(gb) : gb.toFixed(2)} GB`;
}
