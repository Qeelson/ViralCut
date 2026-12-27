// ViralCut platform detection, Step 18.
// Identifies the host environment only. Hardware capability checks are separate steps.
const read = (value) => typeof value === "string" ? value.toLowerCase() : "";

export function detectPlatform(env = globalThis) {
  const nav = env.navigator || {};
  const ua = read(nav.userAgent);
  const platformHint = read(nav.userAgentData?.platform || nav.platform);
  const touchPoints = Number(nav.maxTouchPoints || 0);
  const isIPadOS = platformHint.includes("mac") && touchPoints > 1;

  let os = "unknown";
  if (/android/.test(ua) || platformHint.includes("android")) os = "android";
  else if (/iphone|ipad|ipod/.test(ua) || isIPadOS) os = "ios";
  else if (/windows/.test(ua) || platformHint.includes("win")) os = "windows";
  else if (/macintosh|mac os x/.test(ua) || platformHint.includes("mac")) os = "macos";
  else if (/linux|x11/.test(ua) || platformHint.includes("linux")) os = "linux";

  const androidTablet = os === "android" && !/mobile/.test(ua);
  const mobileHint = Boolean(nav.userAgentData?.mobile) || /iphone|ipod|android.*mobile|windows phone/.test(ua);
  let deviceClass = "desktop";
  if (os === "ios") deviceClass = /ipad/.test(ua) || isIPadOS ? "tablet" : "phone";
  else if (os === "android") deviceClass = androidTablet ? "tablet" : "phone";
  else if (mobileHint) deviceClass = "phone";

  const nativeMarker = Boolean(env.__TAURI__ || env.__TAURI_INTERNALS__);
  const runtime = nativeMarker ? "tauri-native" : "browser";
  const formFactor = deviceClass === "phone" ? "phone" :
    deviceClass === "tablet" ? "tablet" : "computer";

  return Object.freeze({
    schemaVersion: 1,
    os,
    deviceClass,
    formFactor,
    runtime,
    isNativeApp: nativeMarker,
    isBrowser: !nativeMarker,
    userAgentPlatform: nav.userAgentData?.platform || nav.platform || "unavailable",
    detectionConfidence: os === "unknown" ? "unknown" : "best-effort",
    notes: [
      "Operating-system and device-class detection uses browser-provided hints and may be incomplete or spoofed.",
      "This result does not measure CPU, RAM, GPU, codecs, storage, or background-processing support."
    ]
  });
}

export function platformLabel(info) {
  const os = ({android:"Android",ios:"iOS / iPadOS",windows:"Windows",macos:"macOS",linux:"Linux",unknown:"Unknown platform"})[info.os];
  const form = ({phone:"phone",tablet:"tablet",desktop:"computer"})[info.deviceClass];
  const runtime = info.isNativeApp ? "native app" : "browser";
  return form ? os + " " + form + " · " + runtime : os + " · " + runtime;
}
