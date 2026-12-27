// ViralCut codec capability detection, Phase 3 Step 21.
// These checks describe browser playback/decode hints, not guaranteed export/encode support.
const STREAMS = [
  { id: "mp4-h264-aac", label: "MP4 (H.264 video + AAC audio)", type: "video", mime: 'video/mp4; codecs="avc1.42E01E, mp4a.40.2"' },
  { id: "mp4-hevc-aac", label: "MP4 (HEVC video + AAC audio)", type: "video", mime: 'video/mp4; codecs="hvc1.1.6.L93.B0, mp4a.40.2"' },
  { id: "mp4-av1-aac", label: "MP4 (AV1 video + AAC audio)", type: "video", mime: 'video/mp4; codecs="av01.0.05M.08, mp4a.40.2"' },
  { id: "webm-vp8-opus", label: "WebM (VP8 video + Opus audio)", type: "video", mime: 'video/webm; codecs="vp8, opus"' },
  { id: "webm-vp9-opus", label: "WebM (VP9 video + Opus audio)", type: "video", mime: 'video/webm; codecs="vp9, opus"' },
  { id: "webm-av1-opus", label: "WebM (AV1 video + Opus audio)", type: "video", mime: 'video/webm; codecs="av01.0.05M.08, opus"' },
  { id: "audio-mpeg", label: "MP3 audio", type: "audio", mime: "audio/mpeg" },
  { id: "audio-aac", label: "AAC audio", type: "audio", mime: "audio/aac" },
  { id: "audio-wav", label: "WAV audio", type: "audio", mime: "audio/wav" },
  { id: "audio-flac", label: "FLAC audio", type: "audio", mime: "audio/flac" },
  { id: "audio-ogg-opus", label: "Ogg (Opus audio)", type: "audio", mime: 'audio/ogg; codecs="opus"' }
];

export async function detectCodecs(env = globalThis) {
  const doc = env.document;
  let video = null;
  let audio = null;
  try { video = doc?.createElement?.("video") || null; } catch (_) {}
  try { audio = doc?.createElement?.("audio") || null; } catch (_) {}

  const results = await Promise.all(STREAMS.map(async stream => {
    const element = stream.type === "video" ? video : audio;
    let canPlay = "unknown";
    try { if (element?.canPlayType) canPlay = element.canPlayType(stream.mime) || "no"; } catch (_) { canPlay = "unknown"; }
    let mediaSourceSupported = null;
    try {
      if (typeof env.MediaSource?.isTypeSupported === "function" && stream.type === "video") {
        mediaSourceSupported = env.MediaSource.isTypeSupported(stream.mime);
      }
    } catch (_) {}
    let decoding = null;
    try {
      if (typeof env.navigator?.mediaCapabilities?.decodingInfo === "function" && stream.type === "video") {
        const result = await env.navigator.mediaCapabilities.decodingInfo({
          type: "file",
          video: { contentType: stream.mime, width: 1920, height: 1080, bitrate: 5000000, framerate: 30 },
          audio: { contentType: 'audio/mp4; codecs="mp4a.40.2"', channels: "2", bitrate: 128000, samplerate: 48000 }
        });
        decoding = { supported: Boolean(result.supported), smooth: result.smooth ?? null, powerEfficient: result.powerEfficient ?? null };
      }
    } catch (_) { decoding = { status: "check-failed" }; }
    return { ...stream, canPlay, mediaSourceSupported, decoding };
  }));

  return Object.freeze({
    schemaVersion: 1,
    scope: "browser playback and decoding hints",
    codecs: results,
    limitations: [
      "canPlayType() returns a browser hint, not proof that a particular file will decode successfully.",
      "MediaCapabilities results are estimates for the supplied sample profile, not a guarantee for every resolution, bitrate, profile, or file.",
      "MediaSource support is not the same as file import or export support.",
      "These browser checks do not detect native encoder availability or guarantee MP4 rendering support.",
      "Native platform adapters must separately query and test actual demuxer, decoder, encoder, and container support."
    ]
  });
}

export function codecSummary(info) {
  const supported = info.codecs.filter(item => item.canPlay === "probably" || item.canPlay === "maybe");
  const names = supported.slice(0, 4).map(item => item.label);
  if (!names.length) return "No codec support confirmed by browser hints; actual file support remains unknown.";
  return "Playback hints: " + names.join(", ") + (supported.length > names.length ? ", and " + (supported.length - names.length) + " more" : "");
}
