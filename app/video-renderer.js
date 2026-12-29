(function (root) {
  "use strict";
  const CODECS = ["avc1.42001E", "vp09.00.10.08", "av01.0.04M.08"];
  function getCapabilities() {
    return {
      videoEncoder: typeof root.VideoEncoder === "function",
      videoFrame: typeof root.VideoFrame === "function",
      offscreenCanvas: typeof root.OffscreenCanvas === "function",
      canvas: typeof root.document?.createElement === "function",
      supported: typeof root.VideoEncoder === "function" && typeof root.VideoFrame === "function" &&
        (typeof root.OffscreenCanvas === "function" || typeof root.document?.createElement === "function"),
      output: "encoded-video-chunks",
      muxing: false
    };
  }
  function makeCanvas(width, height) {
    const canvas = typeof root.OffscreenCanvas === "function"
      ? new root.OffscreenCanvas(width, height)
      : root.document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    const context = canvas.getContext("2d", { alpha: false, desynchronized: true });
    if (!context) throw new Error("A 2D canvas context is unavailable for local rendering.");
    return { canvas, context };
  }
  function interpolateCrop(plan, timestampMs, sourceWidth, sourceHeight, targetWidth, targetHeight) {
    const frames = Array.isArray(plan?.frames) ? plan.frames : [];
    if (!frames.length) {
      const sourceRatio = sourceWidth / sourceHeight, targetRatio = targetWidth / targetHeight;
      const width = sourceRatio > targetRatio ? targetRatio / sourceRatio : 1;
      const height = sourceRatio > targetRatio ? 1 : sourceRatio / targetRatio;
      return { x: (1-width)/2, y: (1-height)/2, width, height };
    }
    let before = frames[0], after = frames[frames.length - 1];
    for (let i=1;i<frames.length;i++) {
      if (frames[i].timestampMs >= timestampMs) { before=frames[i-1]; after=frames[i]; break; }
      before=frames[i];
    }
    const span = after.timestampMs - before.timestampMs;
    const t = span > 0 ? Math.max(0, Math.min(1, (timestampMs-before.timestampMs)/span)) : 0;
    const mix = key => before[key] + (after[key]-before[key])*t;
    return { x: mix("x"), y: mix("y"), width: mix("width"), height: mix("height") };
  }
  async function supportedConfig(width, height, fps, bitrate) {
    const Encoder = root.VideoEncoder;
    for (const codec of CODECS) {
      const config = { codec, width, height, framerate: fps, bitrate,
        latencyMode: "quality", bitrateMode: "variable", hardwareAcceleration: "no-preference" };
      try {
        const result = await Encoder.isConfigSupported(config);
        if (result?.supported) return result.config || config;
      } catch (_) {}
    }
    throw new Error("This browser has no supported local VideoEncoder configuration for the selected output size.");
  }
  function selectFramesForClip(frames, startMs, endMs) {
    if (!Array.isArray(frames) || !frames.length) throw new Error("Clip cutting requires decoded source frames.");
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs < 0 || endMs <= startMs) {
      throw new Error("A valid ascending clip timestamp range is required.");
    }
    const ordered = frames.map((frame, index) => ({ frame, index,
      timestampMs: Number.isFinite(frame?.timestampMs) ? frame.timestampMs : null }))
      .filter(item => item.timestampMs !== null)
      .sort((a, b) => a.timestampMs - b.timestampMs);
    const selected = ordered.filter(item => item.timestampMs >= startMs && item.timestampMs < endMs);
    if (!selected.length) throw new Error("No decoded video frames fall inside the selected clip timestamps.");
    return selected.map((item, index) => Object.assign({}, item.frame, {
      sourceTimestampMs: item.timestampMs,
      timestampMs: Math.max(0, item.timestampMs - startMs),
      sourceFrameIndex: item.index,
      clipFrameIndex: index
    }));
  }
  async function slicePcmForClip(pcmBlob, pcmMetadata, startMs, endMs) {
    if (!(pcmBlob instanceof Blob)) throw new Error("Clip audio synchronization requires a local PCM Blob.");
    const sampleRate = Number(pcmMetadata?.sampleRate), channels = Number(pcmMetadata?.channels);
    const totalFrames = Number(pcmMetadata?.frames);
    if (!Number.isInteger(sampleRate) || sampleRate < 1 || !Number.isInteger(channels) || channels < 1 ||
        !Number.isSafeInteger(totalFrames) || totalFrames < 1) throw new Error("PCM audio metadata is incomplete or invalid.");
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs < 0 || endMs <= startMs) {
      throw new Error("A valid clip time range is required to synchronize audio.");
    }
    const bytesPerFrame = channels * 4;
    if (pcmBlob.size !== totalFrames * bytesPerFrame) throw new Error("PCM byte length does not match its Float32 frame metadata.");
    const availableDurationMs = totalFrames / sampleRate * 1000;
    const boundedEndMs = Math.min(endMs, availableDurationMs);
    if (startMs >= boundedEndMs) throw new Error("The selected clip range does not overlap the extracted audio.");
    const firstFrame = Math.min(totalFrames, Math.floor(startMs * sampleRate / 1000));
    const endFrame = Math.min(totalFrames, Math.ceil(boundedEndMs * sampleRate / 1000));
    if (endFrame <= firstFrame) throw new Error("The selected clip range contains no audio samples.");
    const source = await pcmBlob.slice(firstFrame * bytesPerFrame, endFrame * bytesPerFrame).arrayBuffer();
    const samples = new Float32Array(source);
    for (let i=0;i<samples.length;i++) if (!Number.isFinite(samples[i])) throw new Error("PCM audio contains a non-finite sample.");
    const alignedBlob = new Blob([source], { type: "application/x-viralcut-pcm-f32le" });
    return {
      blob: alignedBlob,
      metadata: { format: "f32le-interleaved", sampleRate, channels, frames: endFrame-firstFrame,
        bytes: alignedBlob.size, sourceStartMs: firstFrame/sampleRate*1000,
        sourceEndMs: endFrame/sampleRate*1000, clipStartMs: 0,
        durationSeconds: (endFrame-firstFrame)/sampleRate, synchronized: true,
        alignment: "source-timeline-sample-boundary-v1" }
    };
  }
  async function renderClip(options) {
    const opts = options || {};
    const frames = selectFramesForClip(opts.frames, opts.startMs, opts.endMs);
    const result = await renderFrames(Object.assign({}, opts, { frames }));
    let audio = null, captions = null;
    if (opts.audio?.blob && opts.audio?.metadata) {
      audio = await slicePcmForClip(opts.audio.blob, opts.audio.metadata, opts.startMs, opts.endMs);
      if (typeof opts.onAudioReady === "function") opts.onAudioReady(audio);
    }
    if (opts.transcription && root.ViralCutCaptions?.buildCaptionTrack) {
      captions = root.ViralCutCaptions.buildCaptionTrack(opts.transcription, opts.startMs, opts.endMs, opts.captionOptions);
      if (typeof opts.onCaptionsReady === "function") opts.onCaptionsReady(captions);
    }
    return Object.assign({}, result, {
      clip: { startMs: opts.startMs, endMs: opts.endMs, durationMs: opts.endMs - opts.startMs,
        selectedFrameCount: frames.length },
      audio: audio ? { metadata: audio.metadata, output: "synchronized-pcm-segment" } : null,
      captions: captions ? { schemaVersion: captions.schemaVersion, cueCount: captions.cueCount,
        timelineOrigin: captions.timelineOrigin, output: "synchronized-caption-track", track: captions } : null
    });
  }
  async function renderFrames(options) {
    const opts = options || {};
    const frames = opts.frames;
    if (!Array.isArray(frames) || !frames.length) throw new Error("Rendering requires a non-empty array of decoded video frames.");
    const width = Math.floor(opts.width || 720), height = Math.floor(opts.height || 1280);
    const fps = Math.max(1, Math.min(60, Number(opts.fps) || 30));
    if (width < 2 || height < 2 || width > 3840 || height > 2160) throw new Error("Output dimensions must be between 2 and 3840 by 2160 pixels.");
    if (!getCapabilities().supported) throw new Error("WebCodecs VideoEncoder and VideoFrame are required for offline local rendering in this browser.");
    const bitrate = Math.max(250000, Math.min(30000000, Number(opts.bitrate) || Math.round(width*height*fps*0.08)));
    const config = await supportedConfig(width, height, fps, bitrate);
    const { canvas, context } = makeCanvas(width, height);
    let encoderError = null, encodedCount = 0, byteCount = 0, closed = false;
    const encoder = new root.VideoEncoder({
      output(chunk, metadata) {
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        encodedCount++; byteCount += data.byteLength;
        if (typeof opts.onChunk === "function") {
          opts.onChunk({ type: chunk.type, timestamp: chunk.timestamp, duration: chunk.duration ?? null,
            data, decoderConfig: metadata?.decoderConfig || null });
        }
      },
      error(error) { encoderError = error; }
    });
    const abortCheck = () => {
      if (opts.signal?.aborted) throw new Error("CANCELLED: Local video rendering was cancelled.");
      if (encoderError) throw new Error("Video encoding failed: " + (encoderError.message || "unknown encoder error"));
    };
    try {
      encoder.configure(config);
      let previousTimestamp = -1;
      for (let index=0; index<frames.length; index++) {
        abortCheck();
        const item = frames[index];
        const source = item?.image || item?.frame || item?.bitmap;
        if (!source) throw new Error("A decoded frame is missing its image source.");
        const sw = source.displayWidth || source.videoWidth || source.width;
        const sh = source.displayHeight || source.videoHeight || source.height;
        if (!Number.isFinite(sw) || !Number.isFinite(sh) || sw < 1 || sh < 1) throw new Error("A decoded frame has invalid dimensions.");
        const timestampMs = Number.isFinite(item.timestampMs) ? item.timestampMs : index*1000/fps;
        const timestamp = Math.max(previousTimestamp+1, Math.round(timestampMs*1000));
        previousTimestamp = timestamp;
        const sourceTimestampMs = Number.isFinite(item.sourceTimestampMs) ? item.sourceTimestampMs : timestampMs;
        const crop = interpolateCrop(opts.reframePlan, sourceTimestampMs, sw, sh, width, height);
        const sx = Math.max(0, Math.min(sw-1, crop.x*sw));
        const sy = Math.max(0, Math.min(sh-1, crop.y*sh));
        const cw = Math.max(1, Math.min(sw-sx, crop.width*sw));
        const ch = Math.max(1, Math.min(sh-sy, crop.height*sh));
        context.fillStyle = "#000"; context.fillRect(0,0,width,height);
        context.drawImage(source, sx, sy, cw, ch, 0, 0, width, height);
        const videoFrame = new root.VideoFrame(canvas, { timestamp, duration: Math.round(1000000/fps) });
        encoder.encode(videoFrame, { keyFrame: index === 0 || index % Math.max(1, fps*2) === 0 });
        videoFrame.close();
        if (encoder.encodeQueueSize > 4) {
          await new Promise((resolve, reject) => {
            const timer = setInterval(() => {
              if (encoderError) { clearInterval(timer); reject(encoderError); }
              else if (encoder.encodeQueueSize <= 2) { clearInterval(timer); resolve(); }
            }, 10);
          });
        }
        if (typeof opts.onProgress === "function") opts.onProgress({ completed: index+1, total: frames.length, percent: Math.round((index+1)/frames.length*100) });
      }
      abortCheck();
      await encoder.flush();
      abortCheck();
      closed = true;
      return { schemaVersion: 1, method: "webcodecs-canvas-frame-render-v1", codec: config.codec,
        width, height, fps, frameCount: encodedCount, encodedBytes: byteCount,
        output: "encoded-video-chunks", muxed: false };
    } finally {
      if (!closed) { try { await encoder.flush(); } catch (_) {} }
      try { encoder.close(); } catch (_) {}
      if (typeof canvas.close === "function") canvas.close();
    }
  }
  root.ViralCutVideoRenderer = Object.freeze({ getCapabilities, interpolateCrop, selectFramesForClip, slicePcmForClip, renderClip, renderFrames });
})(globalThis);
