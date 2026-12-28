(function (root) {
  "use strict";
  function analyzePixels(imageData, width, height, timestampMs, previousGrid) {
    if (!imageData || !imageData.data || imageData.data.length !== width * height * 4) {
      throw new Error("Frame pixel data is incomplete.");
    }
    const data = imageData.data;
    let brightness = 0, square = 0, saturation = 0, samples = 0;
    const grid = [];
    for (let gy = 0; gy < 8; gy++) {
      for (let gx = 0; gx < 8; gx++) {
        const x = Math.min(width - 1, Math.floor((gx + 0.5) * width / 8));
        const y = Math.min(height - 1, Math.floor((gy + 0.5) * height / 8));
        const i = (y * width + x) * 4;
        const red = data[i], green = data[i + 1], blue = data[i + 2];
        const luma = Math.round(0.2126 * red + 0.7152 * green + 0.0722 * blue);
        grid.push(luma);
        brightness += luma;
        square += luma * luma;
        saturation += Math.max(red, green, blue) - Math.min(red, green, blue);
        samples++;
      }
    }
    brightness /= samples;
    const contrast = Math.sqrt(Math.max(0, square / samples - brightness * brightness));
    const colorfulness = saturation / samples;
    let sceneChangeScore = 0;
    if (Array.isArray(previousGrid) && previousGrid.length === 64) {
      for (let i = 0; i < 64; i++) sceneChangeScore += Math.abs(grid[i] - previousGrid[i]);
      sceneChangeScore = Math.round(sceneChangeScore / 64 * 100) / 100;
    }
    return {
      timestampMs: Math.round(timestampMs),
      brightness: Math.round(brightness * 100) / 100,
      contrast: Math.round(contrast * 100) / 100,
      colorfulness: Math.round(colorfulness * 100) / 100,
      sceneChangeScore,
      lumaGrid: grid
    };
  }
  function detectSalientRegions(imageData, width, height) {
    const data = imageData.data;
    const cells = [];
    for (let gy = 0; gy < 8; gy++) {
      for (let gx = 0; gx < 8; gx++) {
        const x = Math.min(width - 1, Math.floor((gx + 0.5) * width / 8));
        const y = Math.min(height - 1, Math.floor((gy + 0.5) * height / 8));
        const i = (y * width + x) * 4;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const saturation = Math.max(r, g, b) - Math.min(r, g, b);
        cells.push({ gx, gy, luma, saturation });
      }
    }
    const regions = [];
    for (let gy = 0; gy < 8; gy += 2) {
      for (let gx = 0; gx < 8; gx += 2) {
        const group = cells.filter(cell => cell.gx >= gx && cell.gx < gx + 2 && cell.gy >= gy && cell.gy < gy + 2);
        const mean = group.reduce((sum, cell) => sum + cell.luma, 0) / group.length;
        const variance = group.reduce((sum, cell) => sum + Math.abs(cell.luma - mean), 0) / group.length;
        const color = group.reduce((sum, cell) => sum + cell.saturation, 0) / group.length;
        const score = Math.min(100, Math.round(variance * 0.65 + color * 0.2 + Math.abs(mean - 127) * 0.15));
        regions.push({ x: gx / 8, y: gy / 8, width: 0.25, height: 0.25, score });
      }
    }
    return regions.sort((a, b) => b.score - a.score).slice(0, 5);
  }
  let faceDetector = null;
  let faceDetectorUnavailable = false;
  async function detectFaces(canvas) {
    if (typeof root.FaceDetector !== "function" || faceDetectorUnavailable) return { status: "unsupported", faces: [] };
    try {
      if (!faceDetector) faceDetector = new root.FaceDetector({ fastMode: true, maxDetectedFaces: 10 });
      const found = await faceDetector.detect(canvas);
      return {
        status: "available",
        faces: found.map(face => {
          const box = face.boundingBox;
          return {
            x: Math.max(0, box.x / canvas.width),
            y: Math.max(0, box.y / canvas.height),
            width: Math.min(1, box.width / canvas.width),
            height: Math.min(1, box.height / canvas.height),
            confidence: Number.isFinite(face.confidence) ? face.confidence : null
          };
        })
      };
    } catch (error) {
      if (/not supported|not implemented/i.test(error?.message || "")) faceDetectorUnavailable = true;
      return { status: "error", faces: [], error: error?.message || "Face detector failed." };
    }
  }
  function summarize(frames) {
    if (!Array.isArray(frames) || !frames.length) throw new Error("No video frames were analyzed.");
    const changes = frames.slice(1).map(frame => frame.sceneChangeScore);
    const sorted = changes.slice().sort((a, b) => b - a);
    return {
      schemaVersion: 1,
      method: "local-frame-sampling-v1",
      frameCount: frames.length,
      averageBrightness: Math.round(frames.reduce((sum, f) => sum + f.brightness, 0) / frames.length * 100) / 100,
      averageContrast: Math.round(frames.reduce((sum, f) => sum + f.contrast, 0) / frames.length * 100) / 100,
      averageColorfulness: Math.round(frames.reduce((sum, f) => sum + f.colorfulness, 0) / frames.length * 100) / 100,
      strongestSceneChanges: frames.slice(1).map(frame => ({ timestampMs: frame.timestampMs, score: frame.sceneChangeScore }))
        .sort((a, b) => b.score - a.score).slice(0, 8),
      frames
    };
  }
  root.ViralCutVideoFrameAnalysis = Object.freeze({ analyzePixels, detectSalientRegions, detectFaces, summarize });
})(globalThis);
