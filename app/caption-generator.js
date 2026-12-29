(function (root) {
"use strict";
const PRESETS = Object.freeze({
 classic:{fontFamily:"Arial, sans-serif",fontSize:.052,textColor:"#ffffff",backgroundColor:"#111827",backgroundOpacity:.78,outlineColor:"#000000",outlineWidth:.025,position:"bottom",maxLines:2,uppercase:false,emphasisColor:"#facc15"},
 bold:{fontFamily:"Arial Black, Arial, sans-serif",fontSize:.064,textColor:"#ffffff",backgroundColor:"#111827",backgroundOpacity:.88,outlineColor:"#000000",outlineWidth:.04,position:"center",maxLines:2,uppercase:true,emphasisColor:"#facc15"},
 minimal:{fontFamily:"system-ui, sans-serif",fontSize:.044,textColor:"#ffffff",backgroundColor:"#000000",backgroundOpacity:0,outlineColor:"#000000",outlineWidth:.035,position:"bottom",maxLines:2,uppercase:false,emphasisColor:"#a7f3d0"},
 karaoke:{fontFamily:"Arial, sans-serif",fontSize:.058,textColor:"#ffffff",backgroundColor:"#111827",backgroundOpacity:.72,outlineColor:"#000000",outlineWidth:.025,position:"bottom",maxLines:2,uppercase:false,emphasisColor:"#4ade80"}
});
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
function createCaptionStyle(input){
 const v=input||{},preset=PRESETS[v.preset]?v.preset:"classic",base=PRESETS[preset];
 const color=(x,f)=>typeof x==="string"&&/^#[0-9a-f]{6}$/i.test(x)?x:f;
 return {preset,fontFamily:[ "Arial, sans-serif","Arial Black, Arial, sans-serif","system-ui, sans-serif","Georgia, serif","Verdana, sans-serif"].includes(v.fontFamily)?v.fontFamily:base.fontFamily,
 fontSize:clamp(Number.isFinite(v.fontSize)?v.fontSize:base.fontSize,.025,.12),textColor:color(v.textColor,base.textColor),backgroundColor:color(v.backgroundColor,base.backgroundColor),
 backgroundOpacity:clamp(Number.isFinite(v.backgroundOpacity)?v.backgroundOpacity:base.backgroundOpacity,0,1),outlineColor:color(v.outlineColor,base.outlineColor),
 outlineWidth:clamp(Number.isFinite(v.outlineWidth)?v.outlineWidth:base.outlineWidth,0,.08),position:["top","center","bottom"].includes(v.position)?v.position:base.position,
 maxLines:clamp(Number.isInteger(v.maxLines)?v.maxLines:base.maxLines,1,4),uppercase:typeof v.uppercase==="boolean"?v.uppercase:base.uppercase,emphasisColor:color(v.emphasisColor,base.emphasisColor)};
}
function buildCaptionTrack(transcription,clipStartMs,clipEndMs,options){
 const opts=options||{};
 if(!transcription||!Array.isArray(transcription.segments))throw new Error("Timestamped transcription segments are required to generate captions.");
 if(!Number.isFinite(clipStartMs)||!Number.isFinite(clipEndMs)||clipStartMs<0||clipEndMs<=clipStartMs)throw new Error("A valid clip time range is required for captions.");
 const maxWords=Math.max(1,Math.min(12,Math.floor(opts.maxWords||7))),maxChars=Math.max(12,Math.min(80,Math.floor(opts.maxChars||42))),cues=[];
 for(const segment of transcription.segments){
  const ss=Number.isSafeInteger(segment.sourceStartMs)?segment.sourceStartMs:Number.isSafeInteger(transcription.sourceStartMs)&&Number.isSafeInteger(segment.startMs)?transcription.sourceStartMs+segment.startMs:null;
  const se=Number.isSafeInteger(segment.sourceEndMs)?segment.sourceEndMs:Number.isSafeInteger(transcription.sourceStartMs)&&Number.isSafeInteger(segment.endMs)?transcription.sourceStartMs+segment.endMs:null;
  if(ss===null||se===null||se<=ss||typeof segment.text!=="string")continue;
  const a=Math.max(ss,clipStartMs),b=Math.min(se,clipEndMs);if(b<=a)continue;
  const words=segment.text.trim().split(/\s+/).filter(Boolean);if(!words.length)continue;
  const chunks=[];let current=[];
  for(const word of words){const next=current.concat(word);if(current.length&&(next.length>maxWords||next.join(" ").length>maxChars)){chunks.push(current);current=[word];}else current=next;}
  if(current.length)chunks.push(current);
  const weights=chunks.map(x=>x.join(" ").length),total=weights.reduce((sum,x)=>sum+x,0);let cursor=a,consumed=0;
  chunks.forEach((chunk,i)=>{consumed+=weights[i];const end=i===chunks.length-1?b:Math.min(b,a+(b-a)*consumed/total);if(end>cursor)cues.push({index:cues.length,text:chunk.join(" "),sourceStartMs:Math.round(cursor),sourceEndMs:Math.round(end),startMs:Math.round(cursor-clipStartMs),endMs:Math.round(end-clipStartMs)});cursor=end;});
 }
 cues.sort((a,b)=>a.startMs-b.startMs||a.endMs-b.endMs);cues.forEach((cue,i)=>cue.index=i);
 return {schemaVersion:1,method:"timestamped-transcript-caption-track-v1",timelineOrigin:"clip-start",sourceStartMs:clipStartMs,sourceEndMs:clipEndMs,durationMs:clipEndMs-clipStartMs,cueCount:cues.length,cues,maxWords,maxChars,style:createCaptionStyle(opts.style)};
}
function updateCaptionStyle(track,patch){if(!track||!Array.isArray(track.cues))throw new Error("A caption track is required.");const p=patch||{},base=PRESETS[p.preset]?PRESETS[p.preset]:(track.style||{});return Object.assign({},track,{style:createCaptionStyle(Object.assign({},base,p))});}
function editCaptionCue(track,index,patch){
 if(!track||!Array.isArray(track.cues)||!Number.isInteger(index)||!track.cues[index])throw new Error("The selected caption cue does not exist.");
 const old=track.cues[index],v=patch||{},text=typeof v.text==="string"?v.text.trim():old.text,start=v.startMs===undefined?old.startMs:Number(v.startMs),end=v.endMs===undefined?old.endMs:Number(v.endMs);
 if(!text||text.length>240)throw new Error("Caption text must contain 1 to 240 characters.");
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start||end>track.durationMs)throw new Error("Caption timing must stay inside the clip and end after it starts.");
 const cues=track.cues.map((cue,i)=>i===index?Object.assign({},cue,{text,startMs:start,endMs:end,sourceStartMs:track.sourceStartMs+start,sourceEndMs:track.sourceStartMs+end}):Object.assign({},cue));
 if(cues.some((cue,i)=>i>0&&cue.startMs<cues[i-1].startMs))throw new Error("Caption cues must remain in chronological order.");
 return Object.assign({},track,{cues,cueCount:cues.length});
}
function timestamp(ms,comma){const n=Math.max(0,Math.round(ms)),h=Math.floor(n/3600000),m=Math.floor(n%3600000/60000),s=Math.floor(n%60000/1000),x=n%1000;return String(h).padStart(2,"0")+":"+String(m).padStart(2,"0")+":"+String(s).padStart(2,"0")+(comma?",":".")+String(x).padStart(3,"0");}
function toWebVtt(track){if(!track||!Array.isArray(track.cues))throw new Error("A caption track is required.");return "WEBVTT\n\n"+track.cues.map((c,i)=>(i+1)+"\n"+timestamp(c.startMs,false)+" --> "+timestamp(c.endMs,false)+"\n"+c.text.replace(/\r?\n/g," ")).join("\n\n")+"\n";}
function toSrt(track){if(!track||!Array.isArray(track.cues))throw new Error("A caption track is required.");return track.cues.map((c,i)=>(i+1)+"\n"+timestamp(c.startMs,true)+" --> "+timestamp(c.endMs,true)+"\n"+c.text.replace(/\r?\n/g," ")).join("\n\n")+"\n";}
root.ViralCutCaptions=Object.freeze({buildCaptionTrack,createCaptionStyle,updateCaptionStyle,editCaptionCue,toWebVtt,toSrt,presets:Object.keys(PRESETS)});
})(globalThis);
