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
  function boxIoU(a,b){const l=Math.max(a.x,b.x),t=Math.max(a.y,b.y),r=Math.min(a.x+a.width,b.x+b.width),bt=Math.min(a.y+a.height,b.y+b.height),i=Math.max(0,r-l)*Math.max(0,bt-t),u=a.width*a.height+b.width*b.height-i;return u>0?i/u:0;}
  function boxCenterDistance(a,b){return Math.hypot(a.x+a.width/2-b.x-b.width/2,a.y+a.height/2-b.y-b.height/2);}
  function trackBoxes(frames,field,prefix,kind){
    const tracks=[];let nextId=1;
    for(let fi=0;fi<frames.length;fi++){
      const frame=frames[fi],detections=Array.isArray(frame[field])?frame[field]:[],active=tracks.filter(t=>t.lastFrameIndex===fi-1),pairs=[];
      for(const track of active){const prev=track.observations[track.observations.length-1].box;
        for(let di=0;di<detections.length;di++){const box=detections[di],iou=boxIoU(prev,box),dist=boxCenterDistance(prev,box),pa=prev.width*prev.height,na=box.width*box.height,ratio=Math.max(pa,na)/Math.max(.000001,Math.min(pa,na));
          if(ratio>3.5||(iou<.02&&dist>.22))continue;pairs.push({track,detectionIndex:di,score:iou*.65+Math.max(0,1-dist/.32)*.35});}}
      pairs.sort((x,y)=>y.score-x.score);const usedTracks=new Set(),used=new Set();
      for(const pair of pairs){if(usedTracks.has(pair.track.id)||used.has(pair.detectionIndex))continue;const b=detections[pair.detectionIndex];
        pair.track.observations.push({timestampMs:frame.timestampMs,box:{x:b.x,y:b.y,width:b.width,height:b.height},confidence:kind==="face"?(Number.isFinite(b.confidence)?b.confidence:null):b.score});
        pair.track.lastFrameIndex=fi;usedTracks.add(pair.track.id);used.add(pair.detectionIndex);}
      detections.forEach((b,di)=>{if(used.has(di))return;tracks.push({id:prefix+"-"+nextId++,kind,firstTimestampMs:frame.timestampMs,lastTimestampMs:frame.timestampMs,lastFrameIndex:fi,
        observations:[{timestampMs:frame.timestampMs,box:{x:b.x,y:b.y,width:b.width,height:b.height},confidence:kind==="face"?(Number.isFinite(b.confidence)?b.confidence:null):b.score}]});});
      tracks.filter(t=>t.lastFrameIndex===fi).forEach(t=>t.lastTimestampMs=frame.timestampMs);
    }
    return tracks.map(t=>{const v=t.observations.map(o=>o.confidence).filter(Number.isFinite);return{id:t.id,kind:t.kind,firstTimestampMs:t.firstTimestampMs,lastTimestampMs:t.lastTimestampMs,observationCount:t.observations.length,persistence:Math.round(t.observations.length/frames.length*100)/100,averageSignal:v.length?Math.round(v.reduce((x,y)=>x+y,0)/v.length*100)/100:null,observations:t.observations};});
  }
  function trackSubjects(frames){if(!Array.isArray(frames)||!frames.length)throw new Error("Subject tracking requires analyzed frames.");return{method:"adjacent-frame-box-association-v1",faceTracks:trackBoxes(frames,"faces","face","face"),visualRegionTracks:trackBoxes(frames,"salientRegions","visual-region","visual-region")};}
  function createReframePlan(summary, targetAspectRatio) {
    const ratioParts = String(targetAspectRatio || "").split(":").map(Number);
    if (ratioParts.length !== 2 || !ratioParts.every(value => Number.isFinite(value) && value > 0)) {
      throw new Error("A supported target aspect ratio is required for reframing.");
    }
    const sourceWidth = summary.sourceWidth, sourceHeight = summary.sourceHeight;
    if (!Number.isFinite(sourceWidth) || !Number.isFinite(sourceHeight) || sourceWidth <= 0 || sourceHeight <= 0) {
      throw new Error("Source dimensions are required to calculate a crop.");
    }
    const targetRatio = ratioParts[0] / ratioParts[1];
    const sourceRatio = sourceWidth / sourceHeight;
    const cropWidth = sourceRatio > targetRatio ? targetRatio / sourceRatio : 1;
    const cropHeight = sourceRatio > targetRatio ? 1 : sourceRatio / targetRatio;
    const maxX = 1 - cropWidth, maxY = 1 - cropHeight;
    const frames = [];
    let previous = { x: maxX / 2, y: maxY / 2 };
    for (const frame of summary.frames) {
      const faces = Array.isArray(frame.faces) ? frame.faces : [];
      const regions = Array.isArray(frame.salientRegions) ? frame.salientRegions : [];
      let focusX = 0.5, focusY = 0.5, focusSource = "center";
      if (faces.length) {
        const weights = faces.map(face => Math.max(0.1, face.width * face.height));
        const total = weights.reduce((sum, value) => sum + value, 0);
        focusX = faces.reduce((sum, face, index) => sum + (face.x + face.width / 2) * weights[index], 0) / total;
        focusY = faces.reduce((sum, face, index) => sum + (face.y + face.height / 2) * weights[index], 0) / total;
        focusSource = "face-detection";
      } else if (regions.length) {
        const region = regions.slice().sort((a, b) => b.score - a.score)[0];
        focusX = region.x + region.width / 2;
        focusY = region.y + region.height / 2;
        focusSource = "visual-saliency";
      }
      const desired = { x: Math.max(0, Math.min(maxX, focusX - cropWidth / 2)), y: Math.max(0, Math.min(maxY, focusY - cropHeight / 2)) };
      const smoothed = { x: previous.x * 0.55 + desired.x * 0.45, y: previous.y * 0.55 + desired.y * 0.45 };
      smoothed.x = Math.max(0, Math.min(maxX, smoothed.x));
      smoothed.y = Math.max(0, Math.min(maxY, smoothed.y));
      previous = smoothed;
      frames.push({ timestampMs: frame.timestampMs, x: Math.round(smoothed.x * 10000) / 10000,
        y: Math.round(smoothed.y * 10000) / 10000, width: Math.round(cropWidth * 10000) / 10000,
        height: Math.round(cropHeight * 10000) / 10000, focusX: Math.round(focusX * 10000) / 10000,
        focusY: Math.round(focusY * 10000) / 10000, focusSource });
    }
    return { schemaVersion: 1, method: "smoothed-saliency-reframe-guide-v1", targetAspectRatio,
      sourceAspectRatio: Math.round(sourceRatio * 10000) / 10000, frames };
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
      frames,
      subjectTracks: trackSubjects(frames)
    };
  }
  root.ViralCutVideoFrameAnalysis = Object.freeze({ analyzePixels, detectSalientRegions, detectFaces, trackSubjects, createReframePlan, summarize });
})(globalThis);
