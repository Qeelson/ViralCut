(function (root) {
  "use strict";
  const CODECS = ["avc1.42001E", "vp09.00.10.08", "av01.0.04M.08", "vp8"];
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
  function drawCaptionCue(context,track,timestampMs,width,height){
    if(!track||!Array.isArray(track.cues)||!track.cues.length)return false;
    const cue=track.cues.find(item=>timestampMs>=item.startMs&&timestampMs<item.endMs);if(!cue)return false;
    const style=track.style||{},fontSize=Math.max(18,Math.min(height*.12,height*(Number(style.fontSize)||.052)));
    const text=style.uppercase?cue.text.toLocaleUpperCase():cue.text;context.save();context.font="700 "+fontSize+"px "+(style.fontFamily||"Arial, sans-serif");context.textAlign="center";context.textBaseline="middle";
    const maxWidth=width*.88,words=text.split(/\s+/),lines=[];let line="";
    for(const word of words){const next=line?line+" "+word:word;if(line&&context.measureText(next).width>maxWidth){lines.push(line);line=word;}else line=next;}if(line)lines.push(line);
    const maxLines=Math.max(1,Math.min(4,Number(style.maxLines)||2)),shown=lines.slice(0,maxLines);if(lines.length>maxLines)shown[maxLines-1]=shown[maxLines-1].replace(/[.!?,;:]?$/,"")+"…";
    const lineHeight=fontSize*1.18,padX=fontSize*.55,padY=fontSize*.28,widths=shown.map(value=>context.measureText(value).width),boxWidth=Math.min(maxWidth+padX*2,Math.max(...widths)+padX*2),boxHeight=shown.length*lineHeight+padY*2;
    const position=style.position||"bottom",centerY=position==="top"?height*.14+boxHeight/2:position==="center"?height/2:height*.86-boxHeight/2,top=Math.max(0,Math.min(height-boxHeight,centerY-boxHeight/2)),opacity=Math.max(0,Math.min(1,Number(style.backgroundOpacity)||0));
    if(opacity>0){context.globalAlpha=opacity;context.fillStyle=style.backgroundColor||"#111827";context.fillRect((width-boxWidth)/2,top,boxWidth,boxHeight);context.globalAlpha=1;}
    context.lineJoin="round";context.lineWidth=Math.max(0,fontSize*(Number(style.outlineWidth)||0));context.strokeStyle=style.outlineColor||"#000000";context.fillStyle=style.textColor||"#ffffff";
    shown.forEach((value,index)=>{const y=top+padY+lineHeight*(index+.5);if(context.lineWidth>0)context.strokeText(value,width/2,y,maxWidth);context.fillText(value,width/2,y,maxWidth);});context.restore();return true;
  }
  // Smart captions: top placement, spoken-word highlight, frozen "big caption" breaks,
  // with a look that differs between installations so uploads don't all match.
  const LOOKS=[
    {accent:"#ffe234",font:"Arial Black, Arial, sans-serif",upper:true},
    {accent:"#ff9f1c",font:"Impact, Arial Black, sans-serif",upper:true},
    {accent:"#3df5a0",font:"Verdana, Arial, sans-serif",upper:false},
    {accent:"#38d9ff",font:"Trebuchet MS, Arial, sans-serif",upper:false},
    {accent:"#ff4fa3",font:"Georgia, serif",upper:false}
  ];
  function hashText(value){let h=2166136261;for(let i=0;i<value.length;i++){h^=value.charCodeAt(i);h=Math.imul(h,16777619);}return h>>>0;}
  function installSeed(){
    try{let seed=root.localStorage.getItem("viralcut-style-seed");if(!seed){seed=String(Math.random()).slice(2);root.localStorage.setItem("viralcut-style-seed",seed);}return seed;}
    catch(_){return String(Math.random()).slice(2);}
  }
  function planSmartCaptions(track,seed){
    const base=seed+"|"+track.sourceStartMs+"|"+track.cues.map(c=>c.text).join(" ");
    const look=LOOKS[hashText(base)%LOOKS.length];
    const scored=track.cues.map((cue,index)=>({index,cue,score:(/[0-9]/.test(cue.text)?3:0)+(/[?!]/.test(cue.text)?3:0)
      +(/\b(never|always|secret|money|mistake|why|how|best|worst|stop|must|truth|nobody|everyone)\b/i.test(cue.text)?2:0)
      +(hashText(base+"#"+index)%1000)/400})).filter(x=>x.cue.endMs-x.cue.startMs>=900).sort((a,b)=>b.score-a.score);
    const limit=Math.min(3,Math.floor((track.durationMs||0)/12000)),breaks=[];
    for(const item of scored){
      if(breaks.length>=limit)break;
      if(breaks.every(other=>Math.abs(other.startMs-item.cue.startMs)>7000))breaks.push({index:item.index,startMs:item.cue.startMs,endMs:Math.min(item.cue.endMs,item.cue.startMs+2500)});
    }
    return {look,breaks};
  }
  // Word timing is estimated from word length; the transcript only times phrases.
  function spokenWordIndex(words,cue,timestampMs){
    const total=words.reduce((sum,w)=>sum+w.length+1,0);
    const at=(timestampMs-cue.startMs)/Math.max(1,cue.endMs-cue.startMs)*total;
    let used=0;for(let i=0;i<words.length;i++){used+=words[i].length+1;if(at<used)return i;}
    return words.length-1;
  }
  function drawWords(context,words,active,look,width,centerY,size,onlySpoken){
    context.save();context.textAlign="left";context.textBaseline="middle";context.lineJoin="round";
    context.font="900 "+size+"px "+look.font;context.lineWidth=size*.16;context.strokeStyle="#000";
    const space=context.measureText(" ").width,lines=[[]];let used=0;
    words.forEach((word,index)=>{const w=Math.min(width*.88,context.measureText(word).width);
      if(lines[lines.length-1].length&&used+space+w>width*.88){lines.push([]);used=0;}
      lines[lines.length-1].push({word,index,w});used+=(used?space:0)+w;});
    lines.forEach((line,row)=>{let x=(width-line.reduce((sum,item)=>sum+item.w,0)-space*(line.length-1))/2;
      const y=centerY+(row-(lines.length-1)/2)*size*1.16;
      for(const item of line){
        if(!onlySpoken||item.index<=active){context.fillStyle=item.index===active?look.accent:"#fff";
          context.strokeText(item.word,x,y,item.w);context.fillText(item.word,x,y,item.w);}
        x+=item.w+space;}});
    context.restore();
  }
  function drawSmartCaption(context,track,plan,timestampMs,width,height,held){
    const index=track.cues.findIndex(c=>timestampMs>=c.startMs&&timestampMs<c.endMs);if(index<0)return;
    const cue=track.cues[index],look=plan.look;
    const words=(look.upper?cue.text.toLocaleUpperCase():cue.text).split(/\s+/).filter(Boolean);
    const active=spokenWordIndex(words,cue,timestampMs);
    const pause=plan.breaks.find(b=>b.index===index&&timestampMs<b.endMs);
    if(pause&&held){
      if(held.index!==index){held.context.drawImage(context.canvas,0,0);held.index=index;}
      context.drawImage(held.canvas,0,0);
      context.fillStyle="rgba(0,0,0,0.72)";context.fillRect(0,0,width,height);
      drawWords(context,words,active,look,width,height*.5,Math.min(width*.13,height*.085),true);
      return;
    }
    drawWords(context,words,active,look,width,height*.17,Math.min(width*.085,height*.052),false);
  }
  // Layouts for wide video in a tall frame: follow the speaker, split two people, or fit over a blur.
  async function detectFaces(frames){
    if(typeof root.FaceDetector!=="function")return null;
    try{
      const detector=new root.FaceDetector({fastMode:true,maxDetectedFaces:4}),samples=[];let last=-Infinity;
      for(const item of frames){
        const source=item?.image||item?.frame||item?.bitmap,time=item?.timestampMs||0;if(!source||time-last<500)continue;last=time;
        const sw=source.displayWidth||source.videoWidth||source.width;
        const faces=(await detector.detect(source)).map(f=>(f.boundingBox.x+f.boundingBox.width/2)/sw).sort((a,b)=>a-b);
        samples.push({time,faces});
      }
      return samples;
    }catch(_){return null;}
  }
  function chooseLayout(choice,samples,sourceAspect,targetAspect){
    if(sourceAspect<=targetAspect*1.2)return {mode:"crop"};
    const list=samples||[],share=test=>list.length?list.filter(test).length/list.length:0;
    const pair=s=>s.faces.length===2&&s.faces[1]-s.faces[0]>.3;
    const mode=choice&&choice!=="auto"?choice:share(pair)>.5?"split":share(s=>s.faces.length===1)>.6?"follow":"blur";
    if(mode==="split"){
      const pairs=list.filter(pair),mean=i=>pairs.length?pairs.reduce((sum,s)=>sum+s.faces[i],0)/pairs.length:[.25,.75][i];
      return {mode,centers:[mean(0),mean(1)]};
    }
    if(mode==="follow"){
      let x=null;const track=[];
      for(const s of list){if(s.faces.length!==1)continue;const face=s.faces[0];
        // Ignore small movements so the frame stays steady.
        if(x===null||Math.abs(face-x)>.25)x=face;else if(Math.abs(face-x)>.05)x+=(face-x)*.35;
        track.push({time:s.time,x});}
      return {mode,track};
    }
    return {mode};
  }
  function followX(track,time){
    if(!track.length)return null;let previous=track[0];
    for(const point of track){if(point.time>=time){const t=point.time===previous.time?1:Math.max(0,Math.min(1,(time-previous.time)/(point.time-previous.time)));return previous.x+(point.x-previous.x)*t;}previous=point;}
    return previous.x;
  }
  function drawCover(context,source,sw,sh,centerX,dx,dy,dw,dh){
    let cw=sh*dw/dh,ch=sh;if(cw>sw){cw=sw;ch=sw*dh/dw;}
    const sx=Math.max(0,Math.min(sw-cw,centerX*sw-cw/2));
    context.drawImage(source,sx,(sh-ch)/2,cw,ch,dx,dy,dw,dh);
  }
  function drawLayout(context,source,sw,sh,layout,time,width,height,small){
    if(layout.mode==="blur"){
      // Shrinking then enlarging blurs on every browser, including those without canvas filters.
      drawCover(small.context,source,sw,sh,.5,0,0,small.canvas.width,small.canvas.height);
      context.drawImage(small.canvas,0,0,width,height);
      context.fillStyle="rgba(0,0,0,0.35)";context.fillRect(0,0,width,height);
      const h=width*sh/sw;context.drawImage(source,0,0,sw,sh,0,(height-h)/2,width,h);return true;
    }
    if(layout.mode==="split"){
      drawCover(context,source,sw,sh,layout.centers[0],0,0,width,height/2);
      drawCover(context,source,sw,sh,layout.centers[1],0,height/2,width,height/2);return true;
    }
    if(layout.mode==="follow"){
      const x=followX(layout.track,time);if(x===null)return false;
      drawCover(context,source,sw,sh,x,0,0,width,height);return true;
    }
    return false;
  }
  function bytesJoin(parts) {
    const length=parts.reduce((sum,part)=>sum+part.length,0),out=new Uint8Array(length);let offset=0;
    for(const part of parts){out.set(part,offset);offset+=part.length;}return out;
  }
  function hexBytes(hex){return new Uint8Array(hex.match(/../g).map(value=>parseInt(value,16)));}
  function ebmlSize(length) {
    for(let width=1;width<=8;width++){const max=Math.pow(2,7*width)-1;if(length<max){let value=length+max+1,out=new Uint8Array(width);for(let i=width-1;i>=0;i--){out[i]=value&255;value=Math.floor(value/256);}out[0]|=1<<(8-width);return out;}}
    throw new Error("WebM element exceeds the supported EBML size.");
  }
  function ebmlElement(id,data){return bytesJoin([hexBytes(id),ebmlSize(data.length),data]);}
  function ebmlUint(value,width) {const out=new Uint8Array(width);for(let i=width-1;i>=0;i--){out[i]=value&255;value=Math.floor(value/256);}return out;}
  function ebmlText(value){return new TextEncoder().encode(String(value));}
  function ebmlFloat(value){const out=new Uint8Array(8);new DataView(out.buffer).setFloat64(0,value);return out;}
  function webmCodec(codec) {
    if(/^vp09/.test(codec))return "V_VP9";
    if(/^vp8/.test(codec))return "V_VP8";
    if(/^av01/.test(codec))return "V_AV1";
    throw new Error("WebM export requires VP8, VP9 or AV1 video encoding. This browser selected an unsupported codec.");
  }
  function muxWebM(chunks, metadata, audioTrack = null) {
    if(!Array.isArray(chunks)||!chunks.length)throw new Error("WebM export requires at least one encoded video frame.");
    const codecId=webmCodec(metadata.codec),width=Number(metadata.width),height=Number(metadata.height);
    if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1)throw new Error("WebM export dimensions are invalid.");
    const header=ebmlElement("1A45DFA3",bytesJoin([
      ebmlElement("4286",ebmlUint(1,1)),ebmlElement("42F7",ebmlUint(1,1)),
      ebmlElement("42F2",ebmlUint(4,1)),ebmlElement("42F3",ebmlUint(8,1)),
      ebmlElement("4282",ebmlText("webm")),ebmlElement("4287",ebmlUint(4,1)),ebmlElement("4285",ebmlUint(2,1))
    ]));
    const info=ebmlElement("1549A966",bytesJoin([
      ebmlElement("2AD7B1",ebmlUint(1000000,4)),ebmlElement("4D80",ebmlText("ViralCut")),
      ebmlElement("5741",ebmlText("ViralCut local WebM muxer"))
    ]));
    const video=ebmlElement("E0",bytesJoin([ebmlElement("B0",ebmlUint(width,2)),ebmlElement("BA",ebmlUint(height,2))]));
    const videoTrack=ebmlElement("AE",bytesJoin([
      ebmlElement("D7",ebmlUint(1,1)),ebmlElement("73C5",ebmlUint(1,1)),
      ebmlElement("83",ebmlUint(1,1)),ebmlElement("86",ebmlText(codecId)),
      ebmlElement("23E383",ebmlUint(Math.round(1000000000/(Number(metadata.fps)||30)),4)),video
    ]));
    const trackEntries=[videoTrack];
    if(audioTrack){
      if(audioTrack.codec!=="opus"||!Array.isArray(audioTrack.chunks)||!audioTrack.chunks.length)throw new Error("WebM audio track must contain encoded Opus packets.");
      const channels=Number(audioTrack.channels);
      if(![1,2].includes(channels)||audioTrack.sampleRate!==48000)throw new Error("WebM Opus track must be mono or stereo at 48 kHz.");
      const head=new Uint8Array(19);head.set(ebmlText("OpusHead"),0);head[8]=1;head[9]=channels;
      head[10]=0x38;head[11]=0x01;head[12]=0x80;head[13]=0xbb;head[14]=0;head[15]=0;head[16]=0;head[17]=0;head[18]=0;
      const audio=ebmlElement("E1",bytesJoin([ebmlElement("B5",ebmlFloat(48000)),ebmlElement("9F",ebmlUint(channels,1))]));
      trackEntries.push(ebmlElement("AE",bytesJoin([
        ebmlElement("D7",ebmlUint(2,1)),ebmlElement("73C5",ebmlUint(2,1)),
        ebmlElement("83",ebmlUint(2,1)),ebmlElement("86",ebmlText("A_OPUS")),
        ebmlElement("63A2",head),ebmlElement("56AA",ebmlUint(6500000,4)),
        ebmlElement("56BB",ebmlUint(80000000,4)),audio
      ])));
    }
    const tracks=ebmlElement("1654AE6B",bytesJoin(trackEntries));
    const ordered=[
      ...chunks.map(chunk=>({chunk,track:1})),
      ...(audioTrack?audioTrack.chunks.map(chunk=>({chunk,track:2})):[])
    ].sort((a,b)=>a.chunk.timestamp-b.chunk.timestamp);
    const clusters=[];let clusterStart=null,blocks=[];
    function flushCluster(){if(clusterStart===null)return;const payload=[ebmlElement("E7",ebmlUint(clusterStart,4)),...blocks];clusters.push(ebmlElement("1F43B675",bytesJoin(payload)));blocks=[];}
    for(const item of ordered){
      const chunk=item.chunk;
      if(!chunk||!(chunk.data instanceof Uint8Array)||!Number.isFinite(chunk.timestamp)||chunk.timestamp<0)throw new Error("An encoded WebM packet has invalid data or timestamp.");
      const timeMs=Math.round(chunk.timestamp/1000);
      if(clusterStart===null||timeMs-clusterStart>30000){flushCluster();clusterStart=timeMs;}
      const relative=timeMs-clusterStart;
      if(relative>32767)throw new Error("WebM cluster timestamp overflow.");
      const trackNumber=item.track===1?0x81:0x82;
      const block=bytesJoin([new Uint8Array([trackNumber]),ebmlUint(relative,2),new Uint8Array([item.track===1&&chunk.type==="key"?0x80:0]),chunk.data]);
      blocks.push(ebmlElement("A3",block));
    }
    flushCluster();
    const segmentPayload=bytesJoin([info,tracks,...clusters]);
    const unknownSegmentSize=new Uint8Array([0x01,0xff,0xff,0xff,0xff,0xff,0xff,0xff]);
    return new Blob([header,hexBytes("18538067"),unknownSegmentSize,segmentPayload],{type:"video/webm"});
  }
  async function supportedConfig(width, height, fps, bitrate, allowedCodecs = CODECS) {
    const Encoder = root.VideoEncoder;
    for (const codec of allowedCodecs) {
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
  async function decodeMp4VideoSamples(saved, startMs, endMs, options = {}) {
    if (!saved || !(saved.blob instanceof Blob)) throw new Error("Decoding requires locally saved compressed MP4 video samples.");
    if (saved.format !== "concatenated-mp4-video-samples" || !saved.videoConfig?.available) throw new Error("The saved video samples do not include a supported AVC decoder configuration.");
    if (typeof root.VideoDecoder !== "function" || typeof root.EncodedVideoChunk !== "function") throw new Error("This browser does not support WebCodecs VideoDecoder and EncodedVideoChunk.");
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs < 0 || endMs <= startMs) throw new Error("A valid ascending clip timestamp range is required.");
    const sizes = saved.sampleSizes, pts = saved.sampleTimestampsMs, dts = saved.decodeTimestampsMs, durations = saved.sampleDurationsMs, keys = saved.keyframes;
    const count = Number(saved.sampleCount);
    if (![sizes,pts,dts,durations,keys].every(list => Array.isArray(list) && list.length === count) || !Number.isInteger(count) || count < 1) throw new Error("The saved MP4 sample index is incomplete. Extract the video samples again.");
    let keyIndex = keys.reduce((found,isKey,index) => isKey && pts[index] <= startMs ? index : found, -1);
    // Composition offsets can put the first sync frame just after 0:00.
    if (keyIndex < 0) keyIndex = keys.findIndex((isKey,index) => isKey && pts[index] < endMs);
    if (keyIndex < 0) throw new Error("No preceding MP4 sync frame was found for this clip. The file may have an unsupported sync-sample index.");
    const totalBytes = sizes.reduce((sum,value)=>sum+value,0);
    if (totalBytes !== saved.blob.size) throw new Error("Compressed sample sizes do not match the saved video payload.");
    const config = { codec: saved.videoConfig.codec, description: saved.videoConfig.description,
      codedWidth: saved.videoConfig.width, codedHeight: saved.videoConfig.height,
      optimizeForLatency: true, hardwareAcceleration: "no-preference" };
    const support = await root.VideoDecoder.isConfigSupported(config);
    if (!support?.supported) throw new Error("This browser cannot decode the source AVC profile locally.");
    const output = [], errors = [];
    let decoder;
    const maxFrames = Math.max(1, Math.min(18000, Number(options.maxFrames) || 18000));
    const abort = () => { if (options.signal?.aborted) throw new Error("CANCELLED: Local video decoding was cancelled."); };
    decoder = new root.VideoDecoder({
      output(frame) {
        const timestampMs = frame.timestamp / 1000;
        if (timestampMs >= startMs && timestampMs < endMs) {
          if (output.length >= maxFrames) { frame.close(); errors.push("Decoded clip exceeds the safe frame limit. Shorten the clip or lower its frame rate."); return; }
          output.push({ image: frame, timestampMs, sourceTimestampMs: timestampMs });
        } else frame.close();
      },
      error(error) { errors.push(error?.message || "AVC video decoding failed."); }
    });
    try {
      decoder.configure(support.config || config);
      let offset = 0;
      const offsets = new Array(count);
      for (let i=0;i<count;i++) { offsets[i]=offset; offset+=sizes[i]; }
      let lastNeeded = count - 1;
      const decodeLimit = endMs + 10000;
      for (let i=keyIndex;i<count;i++) {
        if (dts[i] > decodeLimit) { lastNeeded=i-1; break; }
      }
      for (let i=keyIndex;i<=lastNeeded;i++) {
        abort();
        const bytes = new Uint8Array(await saved.blob.slice(offsets[i], offsets[i]+sizes[i]).arrayBuffer());
        if (bytes.byteLength !== sizes[i]) throw new Error("A compressed AVC sample could not be read completely.");
        decoder.decode(new root.EncodedVideoChunk({
          type: keys[i] ? "key" : "delta",
          timestamp: Math.round(pts[i] * 1000),
          duration: Math.max(1, Math.round(durations[i] * 1000)),
          data: bytes
        }));
        if (decoder.decodeQueueSize > 8) await new Promise((resolve, reject) => {
          const poll = () => {
            if (options.signal?.aborted) { reject(new Error("CANCELLED: Local video decoding was cancelled.")); return; }
            if (errors.length) { reject(new Error("Local AVC decoding failed: " + errors[0])); return; }
            if (decoder.decodeQueueSize <= 4) { resolve(); return; }
            setTimeout(poll, 10);
          };
          poll();
        });
        if (typeof options.onProgress === "function" && (i%16===0 || i===lastNeeded)) options.onProgress({completed:i-keyIndex+1,total:lastNeeded-keyIndex+1,percent:Math.round((i-keyIndex+1)/(lastNeeded-keyIndex+1)*100)});
      }
      abort();
      await decoder.flush();
      if (errors.length) throw new Error("Local AVC decoding failed: "+errors[0]);
      output.sort((a,b)=>a.timestampMs-b.timestampMs);
      if (!output.length) throw new Error("The decoder produced no frames inside the selected clip range.");
      return {frames:output,codec:saved.videoConfig.codec,width:saved.videoConfig.width,height:saved.videoConfig.height,
        decodedFrameCount:output.length,firstTimestampMs:output[0].timestampMs,lastTimestampMs:output[output.length-1].timestampMs,
        decodeStartSample:keyIndex,decodeEndSample:lastNeeded,method:"webcodecs-avc-mp4-sample-decode-v1"};
    } catch (error) {
      for (const item of output) item.image.close();
      throw error;
    } finally {
      try { decoder.close(); } catch (_) {}
    }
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
  async function encodePcmToOpus(pcmBlob, pcmMetadata, options = {}) {
    if (!(pcmBlob instanceof Blob)) throw new Error("Opus encoding requires a local PCM Blob.");
    const sampleRate=Number(pcmMetadata?.sampleRate),channels=Number(pcmMetadata?.channels),frames=Number(pcmMetadata?.frames);
    if(!Number.isInteger(sampleRate)||sampleRate<8000||sampleRate>192000||![1,2].includes(channels)||!Number.isSafeInteger(frames)||frames<1)throw new Error("PCM metadata must describe mono or stereo Float32 audio.");
    if(pcmBlob.size!==frames*channels*4)throw new Error("PCM byte length does not match its frame metadata.");
    if(typeof root.AudioEncoder!=="function"||typeof root.AudioData!=="function")throw new Error("This browser does not support WebCodecs AudioEncoder and AudioData.");
    const source=new Float32Array(await pcmBlob.arrayBuffer());
    for(let i=0;i<source.length;i++)if(!Number.isFinite(source[i]))throw new Error("PCM audio contains a non-finite sample.");
    const targetRate=48000,targetFrames=Math.max(1,Math.round(frames*targetRate/sampleRate));
    const planar=Array.from({length:channels},()=>new Float32Array(targetFrames));
    for(let i=0;i<targetFrames;i++){
      const position=i*sampleRate/targetRate,lo=Math.min(frames-1,Math.floor(position)),hi=Math.min(frames-1,lo+1),mix=position-lo;
      for(let ch=0;ch<channels;ch++)planar[ch][i]=source[lo*channels+ch]*(1-mix)+source[hi*channels+ch]*mix;
    }
    const config={codec:"opus",sampleRate:targetRate,numberOfChannels:channels,bitrate:Number(options.bitrate)||96000,opus:{application:"audio"}};
    const support=await root.AudioEncoder.isConfigSupported(config);
    if(!support?.supported)throw new Error("This browser does not support local Opus audio encoding.");
    const chunks=[],errors=[];let encodedBytes=0;
    const encoder=new root.AudioEncoder({
      output(chunk,metadata){const data=new Uint8Array(chunk.byteLength);chunk.copyTo(data);chunks.push({type:chunk.type,timestamp:chunk.timestamp,duration:chunk.duration??null,data,decoderConfig:metadata?.decoderConfig||null});encodedBytes+=data.byteLength;},
      error(error){errors.push(error?.message||"Opus encoding failed.");}
    });
    const abort=()=>{if(options.signal?.aborted)throw new Error("CANCELLED: Local audio encoding was cancelled.");if(errors.length)throw new Error(errors[0]);};
    try{
      encoder.configure(support.config||config);
      const frameSize=960;
      for(let offset=0;offset<targetFrames;offset+=frameSize){
        abort();
        const count=Math.min(frameSize,targetFrames-offset),planes=planar.map(plane=>plane.slice(offset,offset+count));
        const interleaved=new Float32Array(count*channels);
        for(let i=0;i<count;i++)for(let ch=0;ch<channels;ch++)interleaved[i*channels+ch]=planes[ch][i];
        const audioData=new root.AudioData({format:"f32",sampleRate:targetRate,numberOfFrames:count,numberOfChannels:channels,timestamp:Math.round(offset*1000000/targetRate),data:interleaved});
        encoder.encode(audioData);audioData.close();
        if(encoder.encodeQueueSize>8)await new Promise(resolve=>{const poll=()=>{if(options.signal?.aborted){reject(new Error("CANCELLED: Local audio encoding was cancelled."));return;}if(encoder.encodeQueueSize<=4||errors.length){resolve();return;}setTimeout(poll,10);};poll();});
        if(typeof options.onProgress==="function")options.onProgress({completed:Math.min(offset+count,targetFrames),total:targetFrames,percent:Math.round(Math.min(offset+count,targetFrames)/targetFrames*100)});
      }
      abort();await encoder.flush();abort();
      if(!chunks.length)throw new Error("Opus encoder returned no audio packets.");
      return {codec:"opus",sampleRate:targetRate,channels,frameCount:targetFrames,durationMs:targetFrames/targetRate*1000,encodedBytes,chunks,codecPrivate:null,method:"webcodecs-opus-pcm-encode-v1"};
    }finally{try{encoder.close();}catch(_){}}
  }

  async function renderClip(options) {
    const opts=options||{};
    const frames=selectFramesForClip(opts.frames,opts.startMs,opts.endMs);
    let captions=null;
    if(opts.captionTrack?.cues?.length)captions=opts.captionTrack;
    else if(opts.transcription&&root.ViralCutCaptions?.buildCaptionTrack)captions=root.ViralCutCaptions.buildCaptionTrack(opts.transcription,opts.startMs,opts.endMs,{style:opts.captionStyle});
    const encodedChunks=[],userChunk=opts.onChunk;
    const renderOptions=Object.assign({},opts,{frames,captionTrack:captions});
    if(opts.outputFormat==="webm")renderOptions.onChunk=chunk=>{encodedChunks.push(chunk);if(typeof userChunk==="function")userChunk(chunk);};
    const result=await renderFrames(renderOptions);
    let audio=null,audioEncoded=null;
    if(opts.audio?.blob&&opts.audio?.metadata){
      audio=await slicePcmForClip(opts.audio.blob,opts.audio.metadata,opts.startMs,opts.endMs);
      if(typeof opts.onAudioReady==="function")opts.onAudioReady(audio);
      if(opts.outputFormat==="webm"){
        audioEncoded=await encodePcmToOpus(audio.blob,audio.metadata,{
          signal:opts.signal,bitrate:opts.audio.bitrate,
          onProgress:opts.onAudioProgress
        });
      }
    }
    if(captions&&typeof opts.onCaptionsReady==="function")opts.onCaptionsReady(captions);
    const videoBlob=opts.outputFormat==="webm"?muxWebM(encodedChunks,result,audioEncoded):null;
    return Object.assign({},result,{
      clip:{startMs:opts.startMs,endMs:opts.endMs,durationMs:opts.endMs-opts.startMs,selectedFrameCount:frames.length},
      video:videoBlob?{format:"webm",mimeType:"video/webm",bytes:videoBlob.size,blob:videoBlob,codec:result.codec,bitrate:result.bitrate,audioIncluded:!!audioEncoded,audioCodec:audioEncoded?.codec||null}:null,
      audio:audio?{metadata:audio.metadata,output:audioEncoded?"opus-audio-track-in-webm":"synchronized-pcm-segment"}:null,
      captions:captions?{schemaVersion:captions.schemaVersion,cueCount:captions.cueCount,timelineOrigin:captions.timelineOrigin,output:"burned-in-video-frames",track:captions}:null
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
    const allowedCodecs = opts.outputFormat === "webm" ? CODECS.filter(codec => /^(vp09|vp8)/.test(codec)) : CODECS;
    const config = await supportedConfig(width, height, fps, bitrate, allowedCodecs);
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
      // Edited caption styles are left exactly as the user set them.
      const smart = opts.captionTrack?.cues?.length && !opts.captionStyle ? planSmartCaptions(opts.captionTrack, opts.styleSeed || installSeed()) : null;
      const held = smart ? Object.assign(makeCanvas(width, height), { index: -1 }) : null;
      const first = frames[0]?.image || frames[0]?.frame || frames[0]?.bitmap;
      const sourceAspect = (first?.displayWidth || first?.videoWidth || first?.width || width) / (first?.displayHeight || first?.videoHeight || first?.height || height);
      const needsFaces = sourceAspect > width/height*1.2 && !["blur","crop"].includes(opts.layout);
      const layout = chooseLayout(opts.layout, needsFaces ? await detectFaces(frames) : null, sourceAspect, width/height);
      const small = layout.mode === "blur" ? makeCanvas(Math.max(2,Math.round(width/24)), Math.max(2,Math.round(height/24))) : null;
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
        // "crop", and "follow" without face positions, use the existing reframing.
        if (!drawLayout(context,source,sw,sh,layout,timestampMs,width,height,small))
          context.drawImage(source, sx, sy, cw, ch, 0, 0, width, height);
        if (smart) drawSmartCaption(context,opts.captionTrack,smart,timestampMs,width,height,held);
        else drawCaptionCue(context,opts.captionTrack,timestampMs,width,height);
        const videoFrame = new root.VideoFrame(canvas, { timestamp, duration: Math.round(1000000/fps) });
        encoder.encode(videoFrame, { keyFrame: index === 0 || index % Math.max(1, fps*2) === 0 });
        videoFrame.close();
        if (encoder.encodeQueueSize > 4) {
          await new Promise((resolve, reject) => {
            const timer = setInterval(() => {
              if (opts.signal?.aborted) { clearInterval(timer); reject(new Error("CANCELLED: Local video rendering was cancelled.")); }
              else if (encoderError) { clearInterval(timer); reject(encoderError); }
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
        width, height, fps, bitrate, frameCount: encodedCount, encodedBytes: byteCount,
        output: "encoded-video-chunks", muxed: false };
    } finally {
      if (!closed) { try { await encoder.flush(); } catch (_) {} }
      try { encoder.close(); } catch (_) {}
      if (typeof canvas.close === "function") canvas.close();
    }
  }
  root.ViralCutVideoRenderer = Object.freeze({ getCapabilities, interpolateCrop, drawCaptionCue, planSmartCaptions, drawSmartCaption, chooseLayout, drawLayout, selectFramesForClip, decodeMp4VideoSamples, encodePcmToOpus, slicePcmForClip, muxWebM, renderClip, renderFrames });
})(globalThis);
