// ViralCut storage detection, Step 22.
// Browser StorageManager reports origin-scoped estimates, not total device disk space.
const finiteNonNegative = value =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;

export async function detectStorage(env = globalThis) {
  const storage = env.navigator?.storage;
  if (!storage || typeof storage.estimate !== "function") {
    return Object.freeze({
      schemaVersion: 1,
      supported: false,
      usageBytes: null,
      quotaBytes: null,
      availableWithinOriginBytes: null,
      usageRatio: null,
      persistent: null,
      persistenceSource: "unavailable",
      source: "unavailable",
      limitations: [
        "This browser does not expose the StorageManager estimate API.",
        "Device-wide free disk space is not available through this browser check."
      ]
    });
  }

  let usageBytes = null;
  let quotaBytes = null;
  let estimateAvailable = false;
  try {
    const estimate = await storage.estimate();
    usageBytes = finiteNonNegative(estimate?.usage);
    quotaBytes = finiteNonNegative(estimate?.quota);
    estimateAvailable = usageBytes !== null || quotaBytes !== null;
  } catch {
    // Keep unknown values explicit; storage estimates may be blocked.
  }

  const availableWithinOriginBytes =
    usageBytes !== null && quotaBytes !== null
      ? Math.max(0, quotaBytes - usageBytes)
      : null;
  const usageRatio =
    usageBytes !== null && quotaBytes !== null && quotaBytes > 0
      ? Math.min(1, usageBytes / quotaBytes)
      : null;

  let persistent = null;
  let persistenceSource = "unavailable";
  if (typeof storage.persisted === "function") {
    try {
      persistent = Boolean(await storage.persisted());
      persistenceSource = "navigator.storage.persisted";
    } catch {
      persistent = null;
    }
  }

  return Object.freeze({
    schemaVersion: 1,
    supported: true,
    usageBytes,
    quotaBytes,
    availableWithinOriginBytes,
    usageRatio,
    persistent,
    persistenceSource,
    source: estimateAvailable ? "navigator.storage.estimate" : "unavailable",
    limitations: [
      "Usage and quota are estimates for this website's storage origin, not the whole device disk.",
      "Browser quotas vary by browser, operating system, user settings, and available device storage.",
      "A reported quota is not a reservation or guarantee that future writes will succeed.",
      "Persistent storage status does not prevent users or operating systems from clearing site data.",
      "Native applications need platform-specific disk-space APIs for device-wide free-space measurements."
    ]
  });
}

export function formatStorageBytes(bytes) {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return "unavailable";
  if (bytes < 1024 ** 3) return (bytes / 1024 ** 2).toFixed(0) + " MB";
  return (bytes / 1024 ** 3).toFixed(2) + " GB";
}

export function storageSummary(info) {
  if (!info.supported) return "Browser storage estimates unavailable";
  if (info.quotaBytes === null || info.usageBytes === null) {
    return "Storage quota or usage estimate unavailable";
  }
  const parts = [
    formatStorageBytes(info.usageBytes) + " used",
    formatStorageBytes(info.quotaBytes) + " site quota"
  ];
  if (info.availableWithinOriginBytes !== null) {
    parts.push(formatStorageBytes(info.availableWithinOriginBytes) + " estimated site quota remaining");
  }
  if (info.persistent === true) parts.push("persistent storage granted");
  else if (info.persistent === false) parts.push("persistent storage not granted");
  return parts.join(" · ");
}
