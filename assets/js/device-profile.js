// ViralCut automatic device profile, Phase 3 Step 23.
// A profile groups detected environment hints; it is not a benchmark or workload approval.
const known = value => value !== null && value !== undefined && value !== "unknown";

export function buildDeviceProfile({ platform, resources, accelerators, codecs, storage } = {}) {
  const os = platform?.os || "unknown";
  const deviceClass = platform?.deviceClass || "unknown";
  const runtime = platform?.runtime || "unknown";
  const isMobile = deviceClass === "phone" || deviceClass === "tablet";
  const isNative = runtime === "tauri-native";

  let profileId = "unknown-environment";
  let profileLabel = "Unclassified environment";
  if (known(os) && isNative && isMobile) {
    profileId = "native-mobile";
    profileLabel = "Native mobile environment";
  } else if (known(os) && isNative && !isMobile) {
    profileId = "native-desktop";
    profileLabel = "Native desktop environment";
  } else if (known(os) && !isNative && isMobile) {
    profileId = "mobile-browser";
    profileLabel = "Mobile browser environment";
  } else if (known(os) && !isNative) {
    profileId = "desktop-browser";
    profileLabel = "Desktop browser environment";
  }

  const memoryGB = resources?.memory?.approximateDeviceMemoryGB ?? null;
  const logicalProcessors = resources?.cpu?.logicalProcessorCount ?? null;
  const storageQuotaKnown = typeof storage?.quotaBytes === "number";
  const storageRemainingKnown = typeof storage?.availableWithinOriginBytes === "number";
  const webgpuAvailable = accelerators?.graphics?.webgpu?.available === true;
  const webglAvailable = accelerators?.graphics?.webgl2Available === true ||
    accelerators?.graphics?.webglAvailable === true;
  const playableCodecHints = Array.isArray(codecs?.codecs)
    ? codecs.codecs.filter(item => item.canPlay === "probably" || item.canPlay === "maybe").map(item => item.id)
    : [];

  const evidence = {
    platformKnown: known(os),
    runtimeKnown: runtime !== "unknown",
    memoryHintKnown: memoryGB !== null,
    processorHintKnown: logicalProcessors !== null,
    graphicsApiHintKnown: Boolean(webgpuAvailable || webglAvailable),
    storageQuotaKnown,
    storageRemainingKnown,
    codecHintsAvailable: playableCodecHints.length > 0,
    npuKnown: accelerators?.npu?.available === true || accelerators?.npu?.available === false
  };

  const unknowns = [];
  if (!evidence.platformKnown) unknowns.push("Operating system");
  if (!evidence.memoryHintKnown) unknowns.push("Memory estimate");
  if (!evidence.processorHintKnown) unknowns.push("Processor count");
  if (!evidence.graphicsApiHintKnown) unknowns.push("Graphics API capability");
  if (!evidence.storageQuotaKnown) unknowns.push("Website storage quota");
  if (!evidence.codecHintsAvailable) unknowns.push("Browser codec hints");
  if (!evidence.npuKnown) unknowns.push("NPU availability");

  const cautions = [
    "This profile is a grouping of browser/native capability hints, not a speed or performance rating.",
    "Do not use this profile alone to approve a video, resolution, model, or processing workload.",
    "Actual input-file inspection, native decoder/encoder checks, runtime memory checks, and short workload tests are still required."
  ];
  if (isMobile && !isNative) {
    cautions.push("A mobile browser profile does not establish reliable screen-off or background processing support.");
  }
  if (!isNative) {
    cautions.push("Browser storage quota is origin-scoped and does not report device-wide free disk space.");
  }

  return Object.freeze({
    schemaVersion: 1,
    profileId,
    profileLabel,
    environment: { os, deviceClass, runtime, isMobile, isNative },
    hints: {
      approximateDeviceMemoryGB: memoryGB,
      logicalProcessorCount: logicalProcessors,
      webgpuAvailable,
      webglAvailable,
      npuAvailable: accelerators?.npu?.available ?? null,
      playableCodecHintIds: playableCodecHints,
      websiteStorageQuotaBytes: storage?.quotaBytes ?? null,
      websiteStorageRemainingBytes: storage?.availableWithinOriginBytes ?? null,
      persistentStorageGranted: storage?.persistent ?? null
    },
    evidence,
    unknowns,
    classification: "environment-only; performance-unrated",
    workloadApproval: false,
    cautions
  });
}

export function deviceProfileSummary(profile) {
  const env = profile.environment;
  const parts = [profile.profileLabel, env.os, env.deviceClass, env.runtime];
  const knownCount = Object.values(profile.evidence).filter(Boolean).length;
  const totalCount = Object.keys(profile.evidence).length;
  return parts.join(" · ") + " · " + knownCount + "/" + totalCount + " evidence checks available";
}
