(function (scope) {
  "use strict";
  const WORKER_ID = "viralcut-media-worker-v1";
  const MAX_MOOV_BYTES = 32 * 1024 * 1024;
  function send(message) { scope.postMessage(Object.assign({ workerId: WORKER_ID }, message)); }
  function ascii(bytes, start, length) {
    let value = "";
    for (let i = start; i < Math.min(start + length, bytes.length); i++) value += String.fromCharCode(bytes[i]);
    return value;
  }
  function findMp4Tracks(bytes) {
    const tracks = { audio: false, video: false };
    for (let i = 4; i + 16 <= bytes.length; i++) {
      if (ascii(bytes, i, 4) !== "hdlr") continue;
      const kind = ascii(bytes, i + 12, 4);
      if (kind === "soun") tracks.audio = true;
      if (kind === "vide") tracks.video = true;
    }
    return tracks;
  }

  function mp4Boxes(bytes, start = 0, end = bytes.length) {
    const boxes = [];
    let offset = start, count = 0;
    while (offset + 8 <= end && count++ < 100000) {
      const view = new DataView(bytes.buffer, bytes.byteOffset + offset, end - offset);
      let size = view.getUint32(0, false), headerSize = 8;
      const type = ascii(bytes, offset + 4, 4);
      if (size === 1) {
        if (offset + 16 > end) break;
        const large = new DataView(bytes.buffer, bytes.byteOffset + offset + 8, 8).getBigUint64(0, false);
        if (large > BigInt(Number.MAX_SAFE_INTEGER)) break;
        size = Number(large); headerSize = 16;
      } else if (size === 0) size = end - offset;
      if (size < headerSize || offset + size > end) break;
      boxes.push({ type, start: offset, dataStart: offset + headerSize, end: offset + size, size });
      offset += size;
    }
    return boxes;
  }
  function childBox(bytes, parent, type) {
    return mp4Boxes(bytes, parent.dataStart, parent.end).find(box => box.type === type) || null;
  }
  function fullBoxView(bytes, box) {
    return new DataView(bytes.buffer, bytes.byteOffset + box.dataStart, box.end - box.dataStart);
  }

  const AAC_SAMPLE_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
  const AAC_CHANNELS = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 8 };
  function descriptorLength(bytes, offset, end) {
    let length = 0, count = 0, value;
    do {
      if (offset + count >= end || count >= 4) throw new Error("MPEG-4 descriptor length is truncated or oversized.");
      value = bytes[offset + count++];
      length = length * 128 + (value & 0x7f);
      if (!Number.isSafeInteger(length)) throw new Error("MPEG-4 descriptor length is unsafe.");
    } while (value & 0x80);
    return { length, bytes: count };
  }
  function findDecoderSpecificInfo(bytes, start, end, depth = 0) {
    if (depth > 5) throw new Error("MPEG-4 descriptor nesting exceeds the safe limit.");
    let offset = start, checked = 0;
    while (offset < end && checked++ < 128) {
      if (offset + 2 > end) throw new Error("MPEG-4 descriptor header is truncated.");
      const tag = bytes[offset++];
      const parsed = descriptorLength(bytes, offset, end);
      offset += parsed.bytes;
      const childEnd = offset + parsed.length;
      if (childEnd > end) throw new Error("MPEG-4 descriptor extends beyond its parent.");
      if (tag === 0x05) return bytes.slice(offset, childEnd);
      let nestedStart = offset;
      if (tag === 0x03) {
        if (nestedStart + 3 > childEnd) throw new Error("ES descriptor is truncated.");
        const flags = bytes[nestedStart + 2]; nestedStart += 3;
        if (flags & 0x80) nestedStart += 2;
        if (flags & 0x40) {
          if (nestedStart >= childEnd) throw new Error("ES descriptor URL length is missing.");
          const urlLength = bytes[nestedStart++];
          nestedStart += urlLength;
        }
        if (flags & 0x20) nestedStart += 2;
      } else if (tag === 0x04) {
        nestedStart += 13;
      } else if (tag !== 0x06) {
        nestedStart = childEnd;
      }
      if (nestedStart > childEnd) throw new Error("MPEG-4 descriptor optional fields exceed their parent.");
      if (nestedStart < childEnd) {
        const found = findDecoderSpecificInfo(bytes, nestedStart, childEnd, depth + 1);
        if (found) return found;
      }
      offset = childEnd;
    }
    if (checked >= 128) throw new Error("MPEG-4 descriptor count exceeds the safe limit.");
    return null;
  }
  function parseAudioSpecificConfig(config, objectTypeIndication) {
    if (!config || config.length < 2 || config.length > 64) throw new Error("AAC AudioSpecificConfig is missing or outside the supported size limit.");
    let bit = 0;
    const read = count => {
      if (count < 1 || count > 24 || bit + count > config.length * 8) throw new Error("AAC AudioSpecificConfig is truncated.");
      let value = 0;
      for (let i = 0; i < count; i++, bit++) value = value * 2 + ((config[bit >> 3] >> (7 - (bit & 7))) & 1);
      return value;
    };
    let objectType = read(5);
    if (objectType === 31) objectType = 32 + read(6);
    const frequencyIndex = read(4);
    const sampleRate = frequencyIndex === 15 ? read(24) : AAC_SAMPLE_RATES[frequencyIndex];
    if (!sampleRate) throw new Error("AAC AudioSpecificConfig uses a reserved sampling-frequency index.");
    const channelConfiguration = read(4);
    let extensionObjectType = null, extensionSampleRate = null;
    if (objectType === 5 || objectType === 29) {
      const extensionIndex = read(4);
      extensionSampleRate = extensionIndex === 15 ? read(24) : AAC_SAMPLE_RATES[extensionIndex];
      if (!extensionSampleRate) throw new Error("AAC SBR extension uses an invalid sampling frequency.");
      extensionObjectType = read(5);
      if (extensionObjectType === 31) extensionObjectType = 32 + read(6);
    }
    if (objectType < 1 || objectType > 42) throw new Error("AAC AudioSpecificConfig uses an unsupported audio object type.");
    const codec = objectTypeIndication === 0x40 ? "mp4a.40." + objectType : null;
    return {
      available: true, format: "AAC AudioSpecificConfig", objectType, objectTypeName: objectType === 2 ? "AAC-LC" : objectType === 5 ? "HE-AAC" : objectType === 29 ? "HE-AACv2" : "AAC object type " + objectType,
      sampleRate, channelConfiguration, channels: AAC_CHANNELS[channelConfiguration] || null,
      extensionObjectType, extensionSampleRate, codec, objectTypeIndication,
      configHex: Array.from(config, byte => byte.toString(16).padStart(2, "0")).join("")
    };
  }
  function parseMp4AacConfig(bytes, stsd) {
    try {
      const entryCount = new DataView(bytes.buffer, bytes.byteOffset + stsd.dataStart, stsd.end - stsd.dataStart).getUint32(4, false);
      if (!entryCount) return { available: false, reason: "MP4 audio sample description has no entries." };
      const entries = mp4Boxes(bytes, stsd.dataStart + 8, stsd.end);
      const entry = entries[0];
      if (!entry || entry.type !== "mp4a") return { available: false, reason: "Audio sample entry is not an MPEG-4 AAC entry." };
      if (entry.end - entry.start < 36) return { available: false, reason: "MP4 audio sample entry is truncated." };
      const sampleVersion = new DataView(bytes.buffer, bytes.byteOffset + entry.dataStart + 8, 2).getUint16(0, false);
      if (sampleVersion !== 0) return { available: false, reason: "Only version 0 MP4 audio sample entries are currently parsed." };
      const children = mp4Boxes(bytes, entry.start + 36, entry.end);
      const esds = children.find(box => box.type === "esds");
      if (!esds || esds.end - esds.dataStart < 5) return { available: false, reason: "AAC decoder configuration (esds) is missing." };
      const descriptorBytes = bytes.subarray(esds.dataStart + 4, esds.end);
      let oti = null;
      const decoderConfig = (() => {
        let offset = 0;
        while (offset + 2 <= descriptorBytes.length) {
          const tag = descriptorBytes[offset++];
          const len = descriptorLength(descriptorBytes, offset, descriptorBytes.length);
          offset += len.bytes;
          if (offset + len.length > descriptorBytes.length) throw new Error("MPEG-4 ES descriptor is truncated.");
          if (tag === 0x03) {
            let p = offset + 3;
            const flags = descriptorBytes[offset + 2];
            if (flags & 0x80) p += 2;
            if (flags & 0x40) p += 1 + descriptorBytes[p];
            if (flags & 0x20) p += 2;
            const limit = offset + len.length;
            while (p + 2 <= limit) {
              const childTag = descriptorBytes[p++];
              const childLength = descriptorLength(descriptorBytes, p, limit);
              p += childLength.bytes;
              if (p + childLength.length > limit) throw new Error("Decoder configuration descriptor is truncated.");
              if (childTag === 0x04) return descriptorBytes.slice(p, p + childLength.length);
              p += childLength.length;
            }
          }
          offset += len.length;
        }
        return null;
      })();
      if (!decoderConfig || decoderConfig.length < 13) return { available: false, reason: "MPEG-4 decoder configuration descriptor is missing or truncated." };
      oti = decoderConfig[0];
      if (oti !== 0x40) return { available: false, reason: "Audio object type indication 0x" + oti.toString(16) + " is not supported by the AAC configuration parser." };
      const asc = findDecoderSpecificInfo(decoderConfig, 13, decoderConfig.length);
      if (!asc) return { available: false, reason: "AAC AudioSpecificConfig descriptor is missing." };
      return parseAudioSpecificConfig(asc, oti);
    } catch (error) {
      return { available: false, reason: error.message || "AAC decoder configuration could not be parsed." };
    }
  }


  function parseMp4AvcConfig(bytes, stsd) {
    try {
      const view = fullBoxView(bytes, stsd);
      if (view.byteLength < 8 || view.getUint32(4, false) < 1) return { available: false, reason: "Video sample description has no entries." };
      const entries = mp4Boxes(bytes, stsd.dataStart + 8, stsd.end);
      const entry = entries[0];
      if (!entry || (entry.type !== "avc1" && entry.type !== "avc3")) return { available: false, reason: "Only AVC/H.264 avc1 and avc3 sample entries are currently supported." };
      if (entry.end - entry.start < 86) return { available: false, reason: "AVC visual sample entry is truncated." };
      const sampleView = new DataView(bytes.buffer, bytes.byteOffset + entry.dataStart, entry.end - entry.dataStart);
      const width = sampleView.getUint16(24, false), height = sampleView.getUint16(26, false);
      const children = mp4Boxes(bytes, entry.dataStart + 78, entry.end);
      const avcC = children.find(box => box.type === "avcC");
      if (!avcC || avcC.end - avcC.dataStart < 7) return { available: false, reason: "AVC decoder configuration (avcC) is missing or truncated." };
      const config = bytes.slice(avcC.dataStart, avcC.end);
      if (config[0] !== 1) return { available: false, reason: "Unsupported AVCDecoderConfigurationRecord version." };
      const spsCount = config[5] & 0x1f;
      let p = 6;
      for (let i = 0; i < spsCount; i++) {
        if (p + 2 > config.length) return { available: false, reason: "AVC sequence-parameter-set length is truncated." };
        const n = (config[p] << 8) | config[p + 1]; p += 2;
        if (!n || p + n > config.length) return { available: false, reason: "AVC sequence-parameter-set payload is truncated." };
        p += n;
      }
      if (p >= config.length) return { available: false, reason: "AVC picture-parameter-set count is missing." };
      const ppsCount = config[p++];
      for (let i = 0; i < ppsCount; i++) {
        if (p + 2 > config.length) return { available: false, reason: "AVC picture-parameter-set length is truncated." };
        const n = (config[p] << 8) | config[p + 1]; p += 2;
        if (!n || p + n > config.length) return { available: false, reason: "AVC picture-parameter-set payload is truncated." };
        p += n;
      }
      if (!spsCount || !ppsCount || !width || !height) return { available: false, reason: "AVC configuration is missing parameter sets or valid dimensions." };
      const hex = value => value.toString(16).padStart(2, "0").toUpperCase();
      return { available: true, codec: entry.type + "." + hex(config[1]) + hex(config[2]) + hex(config[3]), description: config, width, height, spsCount, ppsCount, nalLengthSize: (config[4] & 3) + 1, format: "avcC" };
    } catch (error) {
      return { available: false, reason: error.message || "AVC decoder configuration could not be parsed." };
    }
  }

  function inspectMp4VideoIndex(moov, includeRanges = false) {
    const top = mp4Boxes(moov, 0, moov.length);
    const movie = top.find(box => box.type === "moov");
    const tracks = (movie ? mp4Boxes(moov, movie.dataStart, movie.end) : top).filter(box => box.type === "trak");
    for (const trak of tracks) {
      const mdia = childBox(moov, trak, "mdia");
      const hdlr = mdia && childBox(moov, mdia, "hdlr");
      if (!hdlr || ascii(moov, hdlr.dataStart + 8, 4) !== "vide") continue;
      const mdhd = childBox(moov, mdia, "mdhd"), minf = childBox(moov, mdia, "minf");
      const stbl = minf && childBox(moov, minf, "stbl");
      if (!stbl) return { available:false, reason:"Video sample tables are incomplete." };
      const stsd=childBox(moov,stbl,"stsd"), stsz=childBox(moov,stbl,"stsz");
      const stsc=childBox(moov,stbl,"stsc"), stco=childBox(moov,stbl,"stco")||childBox(moov,stbl,"co64");
      const stts=childBox(moov,stbl,"stts");
      if(!stsd||!stsz||!stsc||!stco||!stts)return {available:false,reason:"Required MP4 video sample tables are missing."};
      const sd=fullBoxView(moov,stsd),sz=fullBoxView(moov,stsz),sc=fullBoxView(moov,stsc),co=fullBoxView(moov,stco),ts=fullBoxView(moov,stts);
      const entryCount=sd.getUint32(4,false), entryStart=stsd.dataStart+8;
      const codec=entryCount?ascii(moov,entryStart+4,4):"unknown";
      const videoConfig=parseMp4AvcConfig(moov,stsd);
      const defaultSize=sz.getUint32(4,false),sampleCount=sz.getUint32(8,false);
      if(!sampleCount||sampleCount>1000000)return {available:false,reason:"Video sample count is empty or exceeds the one-million-sample safety limit."};
      const sizes=new Uint32Array(sampleCount);
      if(defaultSize)sizes.fill(defaultSize);else{if(sz.byteLength<12+sampleCount*4)return {available:false,reason:"Video sample-size table is truncated."};for(let i=0;i<sampleCount;i++)sizes[i]=sz.getUint32(12+i*4,false);}
      const chunkCount=co.getUint32(4,false),offsets=[],wide=stco.type==="co64",ow=wide?8:4;
      if(co.byteLength<8+chunkCount*ow)return {available:false,reason:"Video chunk-offset table is truncated."};
      for(let i=0;i<chunkCount;i++){const n=wide?co.getBigUint64(8+i*8,false):BigInt(co.getUint32(8+i*4,false));if(n>BigInt(Number.MAX_SAFE_INTEGER))return {available:false,reason:"Video chunk offset exceeds the safe integer range."};offsets.push(Number(n));}
      const mapCount=sc.getUint32(4,false),maps=[];
      if(sc.byteLength<8+mapCount*12)return {available:false,reason:"Video sample-to-chunk table is truncated."};
      for(let i=0;i<mapCount;i++)maps.push({first:sc.getUint32(8+i*12,false),count:sc.getUint32(12+i*12,false)});
      const timingCount=ts.getUint32(4,false),timings=[];
      if(ts.byteLength<8+timingCount*8)return {available:false,reason:"Video timing table is truncated."};
      for(let i=0;i<timingCount;i++)timings.push({count:ts.getUint32(8+i*8,false),delta:ts.getUint32(12+i*8,false)});
      const stss=childBox(moov,stbl,"stss"), syncSamples=new Set();
      if(stss){const sv=fullBoxView(moov,stss),count=sv.getUint32(4,false);if(sv.byteLength<8+count*4)return {available:false,reason:"Video sync-sample table is truncated."};for(let i=0;i<count;i++)syncSamples.add(sv.getUint32(8+i*4,false));}
      const ctts=childBox(moov,stbl,"ctts"),compositionOffsets=[];
      if(ctts){
        const cv=fullBoxView(moov,ctts),version=cv.getUint8(0),entryCount=cv.getUint32(4,false);
        if(version!==0&&version!==1)return {available:false,reason:"Unsupported MP4 composition-time-offset table version."};
        if(cv.byteLength<8+entryCount*8)return {available:false,reason:"Video composition-time-offset table is truncated."};
        let mapped=0;
        for(let i=0;i<entryCount;i++){
          const count=cv.getUint32(8+i*8,false),raw=cv.getUint32(12+i*8,false);
          const delta=version===1?(raw>=0x80000000?raw-0x100000000:raw):raw;
          if(!count||mapped+count>sampleCount)return {available:false,reason:"Video composition-time-offset entries do not match the sample count."};
          compositionOffsets.push({count,offset:delta});mapped+=count;
        }
        if(mapped!==sampleCount)return {available:false,reason:"Video composition-time-offset entries do not cover every sample."};
      }
      let sample=0,ti=0,left=timings[0]?.count||0,ci=0,cleft=compositionOffsets[0]?.count||0,totalDuration=0,totalBytes=0;
      const sampleRanges=includeRanges?[]:null;
      for(let chunk=1;chunk<=offsets.length&&sample<sampleCount;chunk++){
        let map=null;for(const item of maps)if(item.first<=chunk)map=item;else break;
        if(!map||!map.count)return {available:false,reason:"Video sample-to-chunk mapping is invalid."};
        let offset=offsets[chunk-1];
        for(let j=0;j<map.count&&sample<sampleCount;j++,sample++){
          if(!Number.isSafeInteger(offset+sizes[sample]))return {available:false,reason:"Video sample offset is unsafe."};
          const duration=left>0?timings[ti].delta:0;
          const decodeTime=totalDuration,compositionOffset=ctts?compositionOffsets[ci].offset:0;
          const presentationTime=decodeTime+compositionOffset;
          if(presentationTime<0)return {available:false,reason:"A video presentation timestamp is negative and cannot be represented by this decode path."};
          if(sampleRanges)sampleRanges.push({offset,size:sizes[sample],decodeTime,presentationTime,compositionOffset,duration,keyframe:!stss||syncSamples.has(sample+1),sampleIndex:sample});
          totalBytes+=sizes[sample];offset+=sizes[sample];
          if(left>0){totalDuration+=duration;left--;}
          if(!left&&ti+1<timings.length){ti++;left=timings[ti].count;}
          if(ctts){cleft--;if(!cleft&&ci+1<compositionOffsets.length){ci++;cleft=compositionOffsets[ci].count;}}
        }
      }
      if(sample!==sampleCount)return {available:false,reason:"Video chunk table does not map every sample."};
      let timescale=null;if(mdhd){const mv=fullBoxView(moov,mdhd),pos=mv.getUint8(0)===1?20:12;if(mv.byteLength>=pos+4)timescale=mv.getUint32(pos,false);}
      return {available:!!timescale,codec,sampleCount,chunkCount,encodedBytes:totalBytes,timescale,durationSeconds:timescale?totalDuration/timescale:null,videoConfig,...(sampleRanges?{sampleRanges:sampleRanges.map(item=>({...item,timestampMs:item.presentationTime/timescale*1000,decodeTimestampMs:item.decodeTime/timescale*1000,compositionOffsetMs:item.compositionOffset/timescale*1000,durationMs:item.duration/timescale*1000}))}:{})};
    }
    return {available:false,reason:"No MP4 video track was found in movie metadata."};
  }

  function inspectMp4AudioIndex(moov, includeRanges = false) {
    const top = mp4Boxes(moov, 0, moov.length);
    const movie = top.find(box => box.type === "moov");
    const tracks = (movie ? mp4Boxes(moov, movie.dataStart, movie.end) : top).filter(box => box.type === "trak");
    for (const trak of tracks) {
      const mdia = childBox(moov, trak, "mdia");
      const hdlr = mdia && childBox(moov, mdia, "hdlr");
      if (!hdlr || ascii(moov, hdlr.dataStart + 8, 4) !== "soun") continue;
      const mdhd = childBox(moov, mdia, "mdhd");
      const minf = childBox(moov, mdia, "minf");
      const stbl = minf && childBox(moov, minf, "stbl");
      if (!stbl) return { available: false, reason: "Audio track sample tables are incomplete." };
      const stsd = childBox(moov, stbl, "stsd"), stsz = childBox(moov, stbl, "stsz");
      const stsc = childBox(moov, stbl, "stsc"), stco = childBox(moov, stbl, "stco") || childBox(moov, stbl, "co64");
      const stts = childBox(moov, stbl, "stts");
      if (!stsd || !stsz || !stsc || !stco || !stts) return { available: false, reason: "Required MP4 audio sample tables are missing." };
      const sd = fullBoxView(moov, stsd), sz = fullBoxView(moov, stsz), sc = fullBoxView(moov, stsc);
      const co = fullBoxView(moov, stco), ts = fullBoxView(moov, stts);
      if (sd.byteLength < 8 || sz.byteLength < 12 || sc.byteLength < 8 || co.byteLength < 8 || ts.byteLength < 8) return { available: false, reason: "An MP4 audio sample table is truncated." };
      const entryCount = sd.getUint32(4, false);
      const codec = entryCount && stsd.end - stsd.dataStart >= 16 ? ascii(moov, stsd.dataStart + 12, 4) : "unknown";
      const audioConfig = parseMp4AacConfig(moov, stsd);
      const defaultSize = sz.getUint32(4, false), sampleCount = sz.getUint32(8, false);
      if (sampleCount > 1000000) return { available: false, reason: "Audio track exceeds the safe one-million-sample indexing limit." };
      const sizes = new Uint32Array(sampleCount);
      if (defaultSize) sizes.fill(defaultSize);
      else {
        if (sz.byteLength < 12 + sampleCount * 4) return { available: false, reason: "MP4 sample-size table is truncated." };
        for (let i = 0; i < sampleCount; i++) sizes[i] = sz.getUint32(12 + i * 4, false);
      }
      const chunkCount = co.getUint32(4, false), chunkOffsets = [];
      const wide = stco.type === "co64", width = wide ? 8 : 4;
      if (co.byteLength < 8 + chunkCount * width) return { available: false, reason: "MP4 chunk-offset table is truncated." };
      for (let i = 0; i < chunkCount; i++) {
        const value = wide ? co.getBigUint64(8 + i * 8, false) : BigInt(co.getUint32(8 + i * 4, false));
        if (value > BigInt(Number.MAX_SAFE_INTEGER)) return { available: false, reason: "An MP4 chunk offset exceeds the safe integer range." };
        chunkOffsets.push(Number(value));
      }
      const mapCount = sc.getUint32(4, false), chunkMap = [];
      if (sc.byteLength < 8 + mapCount * 12) return { available: false, reason: "MP4 sample-to-chunk table is truncated." };
      for (let i = 0; i < mapCount; i++) chunkMap.push({ firstChunk: sc.getUint32(8 + i * 12, false), samplesPerChunk: sc.getUint32(12 + i * 12, false) });
      const durationEntries = ts.getUint32(4, false), durations = [];
      if (ts.byteLength < 8 + durationEntries * 8) return { available: false, reason: "MP4 time-to-sample table is truncated." };
      for (let i = 0; i < durationEntries; i++) durations.push({ count: ts.getUint32(8 + i * 8, false), delta: ts.getUint32(12 + i * 8, false) });
      let sampleIndex = 0, durationIndex = 0, durationRemaining = durations[0]?.count || 0, totalDuration = 0, totalBytes = 0;
      const sampleRanges = includeRanges ? [] : null;
      for (let chunk = 1; chunk <= chunkOffsets.length && sampleIndex < sampleCount; chunk++) {
        let map = null;
        for (const candidate of chunkMap) if (candidate.firstChunk <= chunk) map = candidate; else break;
        if (!map || !map.samplesPerChunk) return { available: false, reason: "MP4 sample-to-chunk mapping is invalid." };
        let offset = chunkOffsets[chunk - 1];
        for (let j = 0; j < map.samplesPerChunk && sampleIndex < sampleCount; j++, sampleIndex++) {
          const size = sizes[sampleIndex];
          if (!Number.isSafeInteger(offset + size)) return { available: false, reason: "MP4 audio sample offset is unsafe." };
          const sampleDuration = durationRemaining > 0 ? durations[durationIndex].delta : 0;
          if (sampleRanges) sampleRanges.push({ offset, size, duration: sampleDuration });
          totalBytes += size; offset += size;
          if (durationRemaining > 0) { totalDuration += sampleDuration; durationRemaining--; }
          if (!durationRemaining && durationIndex + 1 < durations.length) { durationIndex++; durationRemaining = durations[durationIndex].count; }
        }
      }
      if (sampleIndex !== sampleCount) return { available: false, reason: "MP4 chunk table does not map every audio sample." };
      let timescale = null;
      if (mdhd) {
        const mv = fullBoxView(moov, mdhd), pos = mv.getUint8(0) === 1 ? 20 : 12;
        if (mv.byteLength >= pos + 4) timescale = mv.getUint32(pos, false);
      }
      return { available: true, codec, audioConfig, sampleCount, chunkCount, encodedBytes: totalBytes, durationSeconds: timescale ? totalDuration / timescale : null, timescale, ...(sampleRanges ? { sampleRanges } : {}) };
    }
    return { available: false, reason: "No MP4 audio track was found in movie metadata." };
  }


  async function extractMp4VideoPayload(blob, requestId) {
    send({type:"progress",requestId,percent:2,stage:"Locating MP4 movie metadata"});
    let offset=0,moov=null,checked=0;
    while(offset+8<=blob.size&&checked++<10000){
      const header=new Uint8Array(await blob.slice(offset,offset+16).arrayBuffer());
      if(header.length<8)break;
      const view=new DataView(header.buffer,header.byteOffset,header.byteLength);
      let size=view.getUint32(0,false),headerSize=8;const type=ascii(header,4,4);
      if(size===1&&header.length>=16){const large=view.getBigUint64(8,false);if(large>BigInt(Number.MAX_SAFE_INTEGER))break;size=Number(large);headerSize=16;}
      else if(size===0)size=blob.size-offset;
      if(!Number.isSafeInteger(size)||size<headerSize||offset+size>blob.size)break;
      if(type==="moov"){if(size>MAX_MOOV_BYTES)throw new Error("MP4 movie metadata exceeds the safe 32 MiB extraction limit.");moov=new Uint8Array(await blob.slice(offset,offset+size).arrayBuffer());break;}
      offset+=size;
    }
    if(!moov)throw new Error("Could not locate readable MP4 movie metadata.");
    send({type:"progress",requestId,percent:8,stage:"Indexing compressed video samples"});
    const index=inspectMp4VideoIndex(moov,true);
    if(!index.available)throw new Error(index.reason);
    if(index.encodedBytes>268435456)throw new Error("Compressed video exceeds the 256 MiB safe extraction limit. Use a shorter or smaller source video.");
    const parts=[];let extracted=0;
    for(let i=0;i<index.sampleRanges.length;i++){
      const sample=index.sampleRanges[i];
      if(sample.offset<0||sample.size<=0||sample.offset+sample.size>blob.size)throw new Error("An indexed video sample points outside the source file.");
      const part=await blob.slice(sample.offset,sample.offset+sample.size).arrayBuffer();
      if(part.byteLength!==sample.size)throw new Error("A compressed video sample could not be read completely.");
      parts.push(part);extracted+=part.byteLength;
      if(i%32===0||i+1===index.sampleRanges.length)send({type:"progress",requestId,percent:10+Math.round((i+1)/index.sampleRanges.length*85),stage:"Reading video samples "+(i+1)+" of "+index.sampleRanges.length});
    }
    if(extracted!==index.encodedBytes)throw new Error("Extracted video byte count does not match the MP4 sample index.");
    return {videoPayload:new Blob(parts,{type:"application/octet-stream"}),codec:index.codec,videoConfig:index.videoConfig,sampleCount:index.sampleCount,sampleSizes:index.sampleRanges.map(item=>item.size),sampleTimestampsMs:index.sampleRanges.map(item=>item.timestampMs),decodeTimestampsMs:index.sampleRanges.map(item=>item.decodeTimestampMs),compositionOffsetsMs:index.sampleRanges.map(item=>item.compositionOffsetMs),sampleDurationsMs:index.sampleRanges.map(item=>item.durationMs),keyframes:index.sampleRanges.map(item=>item.keyframe),encodedBytes:extracted,timescale:index.timescale,durationSeconds:index.durationSeconds,format:"concatenated-mp4-video-samples",timestampMode:"presentation-time-with-decode-order-samples"};
  }

  async function extractMp4AudioPayload(blob, requestId) {
    send({ type: "progress", requestId, percent: 2, stage: "Locating MP4 movie metadata" });
    let offset = 0, moov = null, boxesChecked = 0;
    while (offset + 8 <= blob.size && boxesChecked < 10000) {
      const header = new Uint8Array(await blob.slice(offset, offset + 16).arrayBuffer());
      if (header.length < 8) break;
      const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
      let size = view.getUint32(0, false);
      const type = ascii(header, 4, 4);
      let headerSize = 8;
      if (size === 1 && header.length >= 16) { const large = view.getBigUint64(8, false); if (large > BigInt(Number.MAX_SAFE_INTEGER)) break; size = Number(large); headerSize = 16; }
      else if (size === 0) size = blob.size - offset;
      if (!Number.isSafeInteger(size) || size < headerSize || offset + size > blob.size) break;
      if (type === "moov") {
        if (size > MAX_MOOV_BYTES) throw new Error("MP4 movie metadata exceeds the safe 32 MiB extraction limit.");
        moov = new Uint8Array(await blob.slice(offset, offset + size).arrayBuffer());
        break;
      }
      offset += size; boxesChecked++;
    }
    if (!moov) throw new Error("Could not locate readable MP4 movie metadata. This file may use an unsupported layout.");
    send({ type: "progress", requestId, percent: 8, stage: "Indexing MP4 audio samples" });
    const index = inspectMp4AudioIndex(moov, true);
    if (!index.available) throw new Error(index.reason);
    if (index.encodedBytes > 268435456) throw new Error("Compressed audio exceeds the 256 MiB safe extraction limit. Choose a shorter or smaller source video.");
    send({ type: "progress", requestId, percent: 10, stage: "Preparing " + index.sampleCount + " compressed audio samples" });
    const parts = [];
    let extracted = 0;
    for (let i = 0; i < index.sampleRanges.length; i++) {
      const sample = index.sampleRanges[i];
      if (sample.offset < 0 || sample.size < 0 || sample.offset + sample.size > blob.size) throw new Error("An indexed audio sample points outside the source file. Extraction stopped safely.");
      const part = await blob.slice(sample.offset, sample.offset + sample.size).arrayBuffer();
      if (part.byteLength !== sample.size) throw new Error("A compressed audio sample could not be read completely.");
      parts.push(part); extracted += part.byteLength;
      if (i % 32 === 0 || i + 1 === index.sampleRanges.length) send({ type: "progress", requestId, percent: 10 + Math.round((i + 1) / Math.max(1, index.sampleRanges.length) * 85), stage: "Reading compressed audio samples " + (i + 1) + " of " + index.sampleRanges.length + " · " + extracted + " of " + index.encodedBytes + " bytes" });
    }
    if (extracted !== index.encodedBytes) throw new Error("Extracted audio byte count does not match the MP4 sample index.");
    return { audioPayload: new Blob(parts, { type: "application/octet-stream" }), codec: index.codec, audioConfig: index.audioConfig, sampleCount: index.sampleCount, sampleSizes: index.sampleRanges.map(sample => sample.size), sampleDurations: index.sampleRanges.map(sample => sample.duration), encodedBytes: extracted, durationSeconds: index.durationSeconds, timescale: index.timescale, format: "concatenated-mp4-samples" };
  }



  async function decodeAacPayload(blob, metadata, requestId) {
    if (typeof AudioDecoder === "undefined" || typeof EncodedAudioChunk === "undefined") throw new Error("WEBCODECS_UNAVAILABLE: This browser does not provide WebCodecs AudioDecoder and EncodedAudioChunk. The compressed audio samples remain saved locally; try a supported browser.");
    if (!metadata || metadata.format !== "concatenated-mp4-samples") throw new Error("The saved compressed audio format is unsupported.");
    const config = metadata.audioConfig;
    if (!config?.available || !config.codec || !config.configHex) throw new Error("UNSUPPORTED_AUDIO_CODEC: A supported AAC AudioSpecificConfig is required before decoding. The compressed samples remain saved locally.");
    if (!Number.isSafeInteger(metadata.sampleCount) || metadata.sampleCount < 1 || metadata.sampleCount > 1000000 || !Array.isArray(metadata.sampleSizes) || metadata.sampleSizes.length !== metadata.sampleCount || !Array.isArray(metadata.sampleDurations) || metadata.sampleDurations.length !== metadata.sampleCount) throw new Error("The saved audio sample index or timing table is incomplete. Extract the audio again.");
    if (!Number.isSafeInteger(metadata.timescale) || metadata.timescale <= 0) throw new Error("A valid MP4 audio timescale is required for timestamped decoding.");
    if (metadata.encodedBytes !== blob.size || blob.size > 268435456) throw new Error("The compressed audio payload size is invalid or exceeds the 256 MiB decoding limit.");
    if (!config.sampleRate || !config.channels) throw new Error("This AAC channel configuration cannot yet be represented safely for WebCodecs.");
    const description = new Uint8Array(config.configHex.match(/.{2}/g).map(value => parseInt(value, 16)));
    if (!description.length || description.length > 64 || description.some(value => !Number.isFinite(value))) throw new Error("The AAC decoder configuration bytes are invalid.");
    const decoderConfig = { codec: config.codec, sampleRate: config.extensionSampleRate || config.sampleRate, numberOfChannels: config.channels, description };
    if (typeof AudioDecoder.isConfigSupported === "function") {
      const support = await AudioDecoder.isConfigSupported(decoderConfig);
      if (!support.supported) throw new Error("AAC_PROFILE_UNSUPPORTED: This browser does not support the extracted AAC profile or channel configuration. The compressed samples remain saved locally.");
    }
    const MAX_PCM_BYTES = 256 * 1024 * 1024;
    let decoderError = null, outputFrames = 0, outputChunks = 0, outputDurationUs = 0, outputSampleRate = null, outputChannels = null, pcmBytes = 0;
    const pcmParts = [];
    const decoder = new AudioDecoder({
      output(audioData) {
        try {
          const frames = audioData.numberOfFrames, channels = audioData.numberOfChannels, sampleRate = audioData.sampleRate;
          if (!Number.isSafeInteger(frames) || frames <= 0 || !Number.isSafeInteger(channels) || channels <= 0 || !Number.isSafeInteger(sampleRate) || sampleRate <= 0) throw new Error("AAC decoder returned invalid PCM frame metadata.");
          if (outputSampleRate !== null && (sampleRate !== outputSampleRate || channels !== outputChannels)) throw new Error("AAC decoder changed sample rate or channel count during this stream.");
          const byteLength = frames * channels * Float32Array.BYTES_PER_ELEMENT;
          if (!Number.isSafeInteger(byteLength) || pcmBytes + byteLength > MAX_PCM_BYTES) throw new Error("Decoded PCM would exceed the 256 MiB in-memory safety limit. Use a shorter source video.");
          const pcm = new Float32Array(frames * channels);
          audioData.copyTo(pcm, { planeIndex: 0, format: "f32" });
          if (pcm.byteLength !== byteLength) throw new Error("AAC decoder returned an unexpected PCM buffer size.");
          pcmParts.push(pcm.buffer);
          pcmBytes += byteLength;
          outputFrames += frames; outputChunks++;
          outputSampleRate = sampleRate; outputChannels = channels;
          outputDurationUs += audioData.duration || 0;
        } catch (error) {
          decoderError = error instanceof Error ? error : new Error("Could not copy decoded audio into PCM.");
        } finally {
          audioData.close();
        }
      },
      error(error) { decoderError = error || new Error("AAC decoder reported an error."); }
    });
    try {
      decoder.configure(decoderConfig);
      let offset = 0, timestamp = 0;
      for (let i = 0; i < metadata.sampleCount; i++) {
        const size = metadata.sampleSizes[i], durationTicks = metadata.sampleDurations[i];
        if (!Number.isSafeInteger(size) || size <= 0 || !Number.isSafeInteger(durationTicks) || durationTicks <= 0 || offset + size > blob.size) throw new Error("AAC sample " + (i + 1) + " has invalid size or timing metadata.");
        const data = new Uint8Array(await blob.slice(offset, offset + size).arrayBuffer());
        if (data.byteLength !== size) throw new Error("AAC sample " + (i + 1) + " could not be read completely.");
        const duration = Math.max(1, Math.round(durationTicks * 1000000 / metadata.timescale));
        decoder.decode(new EncodedAudioChunk({ type: "key", timestamp, duration, data }));
        offset += size; timestamp += duration;
        if (decoderError) throw decoderError;
        if (i % 128 === 0 || i + 1 === metadata.sampleCount) send({ type: "progress", requestId, percent: 5 + Math.round((i + 1) / metadata.sampleCount * 90), stage: "Decoding AAC access units " + (i + 1) + " of " + metadata.sampleCount });
        if (decoder.decodeQueueSize > 32) await new Promise(resolve => {
          const poll = () => decoder.decodeQueueSize <= 16 ? resolve() : setTimeout(poll, 10);
          poll();
        });
      }
      if (offset !== blob.size) throw new Error("AAC sample sizes do not cover the complete compressed payload.");
      await decoder.flush();
      if (decoderError) throw decoderError;
      if (!outputChunks || !outputFrames) throw new Error("The AAC decoder produced no audio frames.");
      if (!pcmBytes || pcmBytes !== outputFrames * outputChannels * Float32Array.BYTES_PER_ELEMENT) throw new Error("Decoded PCM byte count does not match the output frame metadata.");
      return { decoded: true, inputSamples: metadata.sampleCount, outputChunks, outputFrames, sampleRate: outputSampleRate, channels: outputChannels, durationSeconds: outputSampleRate ? outputFrames / outputSampleRate : outputDurationUs / 1000000, codec: config.codec, profile: config.objectTypeName, pcmAvailable: true, pcmBlob: new Blob(pcmParts, { type: "application/x-viralcut-pcm;format=float32;interleaved" }), pcmBytes, pcmFormat: "float32-interleaved", bytesPerSample: Float32Array.BYTES_PER_ELEMENT };
    } catch (error) {
      try { decoder.reset(); } catch {}
      throw new Error(error?.message || "AAC decoding failed.");
    } finally {
      if (decoder.state !== "closed") decoder.close();
    }
  }

  async function packagePcmAsWav(blob, metadata, requestId) {
    if (!metadata || metadata.format !== "float32-interleaved") throw new Error("Only saved interleaved Float32 PCM can be packaged as WAV.");
    const sampleRate = metadata.sampleRate, channels = metadata.channels, frames = metadata.frames;
    if (!Number.isSafeInteger(sampleRate) || sampleRate < 1 || sampleRate > 384000 || !Number.isSafeInteger(channels) || channels < 1 || channels > 8 || !Number.isSafeInteger(frames) || frames < 1) throw new Error("PCM sample rate, channel count, or frame count is invalid.");
    const expectedBytes = frames * channels * 4;
    if (!Number.isSafeInteger(expectedBytes) || expectedBytes !== blob.size || expectedBytes > 0xffffffff - 36) throw new Error("PCM byte length is inconsistent or too large for a standard RIFF/WAV file.");
    const blockAlign = channels * 4, byteRate = sampleRate * blockAlign;
    if (!Number.isSafeInteger(byteRate) || byteRate > 0xffffffff) throw new Error("PCM WAV byte rate exceeds the supported RIFF limit.");
    const header = new ArrayBuffer(44), view = new DataView(header);
    const write = (offset, value) => { for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i)); };
    write(0, "RIFF"); view.setUint32(4, 36 + expectedBytes, true); write(8, "WAVE");
    write(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 3, true);
    view.setUint16(22, channels, true); view.setUint32(24, sampleRate, true); view.setUint32(28, byteRate, true);
    view.setUint16(32, blockAlign, true); view.setUint16(34, 32, true);
    write(36, "data"); view.setUint32(40, expectedBytes, true);
    send({ type: "progress", requestId, percent: 90, stage: "Building WAV header and packaging local PCM" });
    const wavBlob = new Blob([header, blob], { type: "audio/wav" });
    if (wavBlob.size !== expectedBytes + 44) throw new Error("The generated WAV size does not match its PCM payload.");
    return { wavBlob, format: "wav-ieee-float32", sampleRate, channels, frames, pcmBytes: expectedBytes, wavBytes: wavBlob.size, durationSeconds: frames / sampleRate, headerBytes: 44 };
  }

  async function validateAudioPayload(blob, metadata, requestId) {
    if (!metadata || metadata.format !== "concatenated-mp4-samples") throw new Error("The saved audio payload format is missing or unsupported.");
    if (!Array.isArray(metadata.sampleSizes) || metadata.sampleSizes.length !== metadata.sampleCount || metadata.sampleSizes.length < 1 || metadata.sampleSizes.length > 1000000) throw new Error("Audio sample count does not match its saved sample-size index.");
    if (!Number.isSafeInteger(metadata.encodedBytes) || metadata.encodedBytes !== blob.size || metadata.encodedBytes > 268435456) throw new Error("Audio payload size does not match its extraction record or exceeds the 256 MiB validation limit.");
    if (typeof metadata.codec !== "string" || !metadata.codec || metadata.codec === "unknown") throw new Error("Audio codec metadata is missing; this payload cannot be safely validated for decoding.");
    let expectedBytes = 0;
    for (let i = 0; i < metadata.sampleSizes.length; i++) {
      const size = metadata.sampleSizes[i];
      if (!Number.isSafeInteger(size) || size <= 0 || size > 67108864) throw new Error("Audio sample " + (i + 1) + " has an invalid or oversized byte length.");
      expectedBytes += size;
      if (!Number.isSafeInteger(expectedBytes) || expectedBytes > metadata.encodedBytes) throw new Error("Audio sample sizes exceed the saved payload length.");
    }
    if (expectedBytes !== blob.size) throw new Error("The sum of indexed audio sample sizes does not equal the saved payload length.");
    if (metadata.durationSeconds != null && (!Number.isFinite(metadata.durationSeconds) || metadata.durationSeconds <= 0)) throw new Error("Audio duration metadata is invalid.");
    if (metadata.timescale != null && (!Number.isSafeInteger(metadata.timescale) || metadata.timescale <= 0)) throw new Error("Audio timescale metadata is invalid.");
    const crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let value = n;
      for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (0xedb88320 & -(value & 1));
      crcTable[n] = value >>> 0;
    }
    let crc = 0xffffffff, bytesRead = 0;
    const chunkBytes = 1024 * 1024;
    while (bytesRead < blob.size) {
      const end = Math.min(blob.size, bytesRead + chunkBytes);
      const data = new Uint8Array(await blob.slice(bytesRead, end).arrayBuffer());
      if (data.byteLength !== end - bytesRead) throw new Error("Audio payload validation encountered an incomplete read.");
      for (let i = 0; i < data.length; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ data[i]) & 255];
      bytesRead = end;
      send({ type: "progress", requestId, percent: Math.min(95, Math.round(bytesRead / blob.size * 95)), stage: "Checking extracted audio bytes " + bytesRead + " of " + blob.size });
    }
    crc = (crc ^ 0xffffffff) >>> 0;
    return { valid: true, codec: metadata.codec, sampleCount: metadata.sampleCount, encodedBytes: bytesRead, durationSeconds: metadata.durationSeconds, checksumAlgorithm: "CRC-32", checksum: crc.toString(16).padStart(8, "0"), validatedAt: new Date().toISOString(), format: metadata.format };
  }

  async function inspectSource(blob, requestId) {
    send({ type: "progress", requestId, percent: 8, stage: "Reading local file signature" });
    const head = new Uint8Array(await blob.slice(0, 64).arrayBuffer());
    const signature = ascii(head, 0, 4);
    let container = "unknown";
    if (ascii(head, 4, 4) === "ftyp") container = "mp4";
    else if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) container = "webm-or-matroska";
    else if (signature === "RIFF" && ascii(head, 8, 4) === "AVI ") container = "avi";
    else if (head[0] === 0x47) container = "mpeg-transport-stream";
    send({ type: "progress", requestId, percent: 30, stage: "Checking container structure" });
    let tracks = { audio: null, video: null };
    let inspectionNote = "Container recognized only by its file signature; detailed track inspection is unavailable for this format.";
    if (container === "mp4") {
      let offset = 0, moov = null, boxesChecked = 0;
      while (offset + 8 <= blob.size && boxesChecked < 10000) {
        const header = new Uint8Array(await blob.slice(offset, offset + 16).arrayBuffer());
        if (header.length < 8) break;
        const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
        let size = view.getUint32(0, false);
        const type = ascii(header, 4, 4);
        let headerSize = 8;
        if (size === 1 && header.length >= 16) { size = Number(view.getBigUint64(8, false)); headerSize = 16; }
        else if (size === 0) size = blob.size - offset;
        if (!Number.isSafeInteger(size) || size < headerSize || offset + size > blob.size) break;
        if (type === "moov") {
          if (size > MAX_MOOV_BYTES) { inspectionNote = "MP4 movie metadata exceeds the safe inspection limit."; break; }
          moov = new Uint8Array(await blob.slice(offset, offset + size).arrayBuffer());
          break;
        }
        offset += size;
        boxesChecked++;
      }
      if (moov) {
        tracks = findMp4Tracks(moov);
        inspectionNote = "MP4 track handlers inspected locally.";
        if (tracks.video) tracks.videoIndex = inspectMp4VideoIndex(moov);
        if (tracks.audio) {
          tracks.audioIndex = inspectMp4AudioIndex(moov);
          if (tracks.audioIndex.available) tracks.audioExtraction = { available: true, reason: "Compressed MP4 sample extraction and local AAC-to-PCM decoding are available when the browser supports the required WebCodecs profile." };
        }
      } else {
        inspectionNote = "MP4 signature recognized, but readable movie metadata was not found within inspection limits.";
      }
    }
    send({ type: "progress", requestId, percent: 80, stage: "Checking browser media capabilities" });
    const capabilities = {
      webCodecsVideoDecoder: typeof VideoDecoder !== "undefined",
      webCodecsAudioDecoder: typeof AudioDecoder !== "undefined",
      encodedAudioChunk: typeof EncodedAudioChunk !== "undefined",
      audioContext: typeof OffscreenAudioContext !== "undefined" || typeof AudioContext !== "undefined"
    };
    let audioDecoding = { available: false, code: "NO_INDEXED_AUDIO", reason: "No indexed MP4 audio track is available for local decoding." };
    const audioConfig = tracks.audioIndex?.audioConfig;
    if (container !== "mp4") {
      audioDecoding = { available: false, code: "UNSUPPORTED_CONTAINER", reason: "Audio decoding is currently limited to indexed AAC audio in MP4 or MOV files. This container can be inspected, but its audio cannot yet be extracted or decoded." };
    } else if (!tracks.audio) {
      audioDecoding = { available: false, code: "NO_AUDIO_TRACK", reason: "No audio track was detected in this MP4 file." };
    } else if (!tracks.audioIndex?.available) {
      audioDecoding = { available: false, code: "UNSUPPORTED_MP4_LAYOUT", reason: tracks.audioIndex?.reason || "The MP4 audio sample tables could not be indexed." };
    } else if (!audioConfig?.available || !audioConfig.codec || !audioConfig.configHex) {
      audioDecoding = { available: false, code: "UNSUPPORTED_AUDIO_CODEC", reason: audioConfig?.reason || "The audio track is not a supported AAC configuration. Compressed sample extraction may still be possible, but decoding is not." };
    } else if (!capabilities.webCodecsAudioDecoder || !capabilities.encodedAudioChunk) {
      audioDecoding = { available: false, code: "WEBCODECS_UNAVAILABLE", reason: "This browser does not provide the WebCodecs AudioDecoder and EncodedAudioChunk APIs required by ViralCut. The source stays on this device; use a supported browser or installed native app when available." };
    } else if (!audioConfig.channels) {
      audioDecoding = { available: false, code: "UNSUPPORTED_CHANNEL_LAYOUT", reason: "This AAC channel layout is not yet supported by ViralCut's local decoder." };
    } else {
      try {
        const description = new Uint8Array(audioConfig.configHex.match(/.{2}/g).map(value => parseInt(value, 16)));
        const config = { codec: audioConfig.codec, sampleRate: audioConfig.extensionSampleRate || audioConfig.sampleRate, numberOfChannels: audioConfig.channels, description };
        if (typeof AudioDecoder.isConfigSupported === "function") {
          const support = await AudioDecoder.isConfigSupported(config);
          audioDecoding = support.supported
            ? { available: true, code: "SUPPORTED", reason: "The browser reports support for this AAC profile. Actual decoding can still fail if the media bitstream is damaged or uses unsupported features." }
            : { available: false, code: "AAC_PROFILE_UNSUPPORTED", reason: "The browser's WebCodecs decoder does not support this AAC profile or channel configuration. Compressed samples can be retained, but PCM/WAV generation is unavailable in this browser." };
        } else {
          audioDecoding = { available: true, code: "SUPPORT_CHECK_UNAVAILABLE", reason: "WebCodecs is present, but this browser cannot preflight the AAC profile. ViralCut will attempt decoding only when requested." };
        }
      } catch (error) {
        audioDecoding = { available: false, code: "AAC_CONFIG_REJECTED", reason: "The browser rejected this AAC decoder configuration: " + (error.message || "unknown configuration error") };
      }
    }
    return {
      sizeBytes: blob.size, mimeType: blob.type || "application/octet-stream", container, signature, tracks, capabilities, audioDecoding,
      audioExtraction: tracks.audioExtraction || { available: false, reason: "No supported indexed MP4 audio track is available for compressed sample extraction." },
      inspectionNote
    };
  }
  scope.onmessage = async function (event) {
    const message = event.data || {};
    const { requestId, job, blob } = message;
    try {
      if (!requestId || !job || job.schemaVersion !== 1 || !job.id || !job.source) throw new Error("The processing job is invalid or unsupported.");
      if (!(blob instanceof Blob)) throw new Error("The local source video could not be transferred to the worker.");
      if (blob.size !== job.source.sizeBytes) throw new Error("The saved video size does not match the project source record.");
      if (blob.type && job.source.mimeType && blob.type !== job.source.mimeType) throw new Error("The saved video type does not match the project source record.");
      if (message.type === "source-preflight") {
        send({ type: "progress", requestId, percent: 10, stage: "Checking job and source" });
        const sample = await blob.slice(0, Math.min(blob.size, 32)).arrayBuffer();
        send({ type: "progress", requestId, percent: 80, stage: "Source sample read" });
        send({ type: "completed", requestId, result: { ready: true, sourceBytes: blob.size, sampleBytesRead: sample.byteLength, operation: "source-preflight" } });
      } else if (message.type === "media-inspect") {
        const result = await inspectSource(blob, requestId);
        send({ type: "completed", requestId, result: Object.assign({ operation: "media-inspect" }, result) });
      } else if (message.type === "video-sample-extract") {
        if (!/\.mp4$|\.m4v$|\.mov$/i.test(job.source.name || "") && !/(mp4|quicktime)/i.test(blob.type || "")) throw new Error("Initial local video sample extraction supports MP4 and MOV files only.");
        const result = await extractMp4VideoPayload(blob, requestId);
        send({ type: "completed", requestId, result: Object.assign({ operation: "video-sample-extract" }, result) });
      } else if (message.type === "audio-sample-extract") {
        if (!/\.mp4$|\.m4v$|\.mov$/i.test(job.source.name || "") && !/(mp4|quicktime)/i.test(blob.type || "")) throw new Error("Initial local audio sample extraction supports MP4 and MOV files only.");
        const result = await extractMp4AudioPayload(blob, requestId);
        send({ type: "completed", requestId, result: Object.assign({ operation: "audio-sample-extract" }, result) });
      } else if (message.type === "audio-aac-decode") {
        const result = await decodeAacPayload(blob, message.audioMetadata, requestId);
        send({ type: "completed", requestId, result: Object.assign({ operation: "audio-aac-decode" }, result) });
      } else if (message.type === "audio-pcm-wav") {
        const result = await packagePcmAsWav(blob, message.audioMetadata, requestId);
        send({ type: "completed", requestId, result: Object.assign({ operation: "audio-pcm-wav" }, result) });
      } else if (message.type === "audio-sample-validate") {
        const result = await validateAudioPayload(blob, message.audioMetadata, requestId);
        send({ type: "completed", requestId, result: Object.assign({ operation: "audio-sample-validate" }, result) });
      } else {
        throw new Error("Unsupported local media worker operation.");
      }
    } catch (error) {
      send({ type: "error", requestId, message: error && error.message ? error.message : "Local media worker failed." });
    }
  };
})(self);
