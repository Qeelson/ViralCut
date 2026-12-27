// ViralCut local highlight-detection contract, Phase 6 Step 46.
// Defines evidence-based candidate windows and scoring boundaries; it does not bundle an AI model.
export const HIGHLIGHT_DETECTION_VERSION = 1;
const isRecord=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const isText=value=>typeof value==="string"&&value.trim().length>0;
const finite=value=>Number.isFinite(value);
const clamp01=value=>Math.max(0,Math.min(1,value));

export function createHighlightDetectionRequest({jobId,requestId,sourceDurationMs,transcriptArtifactReference,sceneManifestReference,motionManifestReference,audioAnalysisReference=null,requestedClipCount=5,minClipDurationMs=15000,maxClipDurationMs=60000,contextPaddingMs=1500,maxCandidates=500,language="auto"}={}) {
  if(![jobId,requestId,transcriptArtifactReference,sceneManifestReference,motionManifestReference].every(isText)) throw new TypeError("Job/request IDs and transcript, scene, and motion references are required.");
  if(!finite(sourceDurationMs)||sourceDurationMs<=0) throw new RangeError("Source duration must be positive.");
  if(!Number.isSafeInteger(requestedClipCount)||requestedClipCount<1||requestedClipCount>100) throw new RangeError("Requested clip count must be between 1 and 100.");
  if(!Number.isSafeInteger(minClipDurationMs)||!Number.isSafeInteger(maxClipDurationMs)||minClipDurationMs<1000||maxClipDurationMs<minClipDurationMs||maxClipDurationMs>600000) throw new RangeError("Clip duration bounds are invalid.");
  if(!Number.isSafeInteger(contextPaddingMs)||contextPaddingMs<0||contextPaddingMs>30000) throw new RangeError("Context padding is outside the supported range.");
  if(!Number.isSafeInteger(maxCandidates)||maxCandidates<1||maxCandidates>10000) throw new RangeError("Candidate limit is outside the supported range.");
  if(audioAnalysisReference!==null&&!isText(audioAnalysisReference)) throw new TypeError("Audio analysis reference must be null or a non-empty reference.");
  return Object.freeze({contractVersion:HIGHLIGHT_DETECTION_VERSION,jobId,requestId,sourceDurationMs,inputs:Object.freeze({transcriptArtifactReference,sceneManifestReference,motionManifestReference,audioAnalysisReference}),requestedClipCount,duration:Object.freeze({minMs:minClipDurationMs,maxMs:maxClipDurationMs}),contextPaddingMs,maxCandidates,language,execution:Object.freeze({localOnly:true,networkRequired:false,realtimePlaybackRequired:false,sourceMustRemainUnmodified:true})});
}

export function scoreHighlightEvidence(evidence,weights={}) {
  if(!isRecord(evidence)) throw new TypeError("Evidence object is required.");
  const dimensions=["speechEmphasis","semanticRelevance","audioEnergy","visualActivity","sceneTransition","speakerInteraction"];
  const normalized={};
  for(const key of dimensions){
    const value=evidence[key]??0;
    if(!finite(value)||value<0||value>1) throw new RangeError(`Evidence ${key} must be between 0 and 1.`);
    normalized[key]=value;
  }
  const defaults={speechEmphasis:0.28,semanticRelevance:0.30,audioEnergy:0.12,visualActivity:0.10,sceneTransition:0.05,speakerInteraction:0.15};
  const merged={...defaults,...weights};
  let totalWeight=0,score=0;
  for(const key of dimensions){
    const weight=merged[key];
    if(!finite(weight)||weight<0) throw new RangeError(`Weight ${key} must be non-negative.`);
    score+=normalized[key]*weight;
    totalWeight+=weight;
  }
  return Object.freeze({score:totalWeight?clamp01(score/totalWeight):0,evidence:Object.freeze(normalized),weights:Object.freeze(merged),dimensionsUsed:dimensions.filter(key=>normalized[key]>0)});
}

export function validateHighlightCandidates(candidates,request) {
  const reasons=[];
  if(!isRecord(request)||request.contractVersion!==HIGHLIGHT_DETECTION_VERSION) reasons.push("Matching versioned highlight request is required.");
  if(!Array.isArray(candidates)||candidates.length>(request?.maxCandidates??0)) reasons.push("Candidate list is missing or exceeds the configured limit.");
  if(reasons.length)return Object.freeze({valid:false,reasons});
  const ids=new Set();
  for(const candidate of candidates){
    if(!isRecord(candidate)||!isText(candidate.id)||ids.has(candidate.id)){reasons.push("Candidate IDs must be unique non-empty strings.");continue;}
    ids.add(candidate.id);
    if(!finite(candidate.startMs)||!finite(candidate.endMs)||candidate.startMs<0||candidate.endMs<=candidate.startMs||candidate.endMs>request.sourceDurationMs+50) reasons.push(`Candidate ${candidate.id} has invalid source-time bounds.`);
    else {
      const duration=candidate.endMs-candidate.startMs;
      if(duration<request.duration.minMs||duration>request.duration.maxMs) reasons.push(`Candidate ${candidate.id} is outside requested duration bounds.`);
    }
    if(!finite(candidate.score)||candidate.score<0||candidate.score>1) reasons.push(`Candidate ${candidate.id} score must be normalized from 0 to 1.`);
    if(!isRecord(candidate.evidence)||!Array.isArray(candidate.evidence.references)) reasons.push(`Candidate ${candidate.id} must include traceable evidence references.`);
    if(candidate.evidence?.references?.some(ref=>!isText(ref))) reasons.push(`Candidate ${candidate.id} contains an invalid evidence reference.`);
    if(candidate.startMs<0||candidate.endMs>request.sourceDurationMs+50) reasons.push(`Candidate ${candidate.id} exceeds source bounds.`);
  }
  return Object.freeze({valid:reasons.length===0,reasons});
}

export function rankHighlightCandidates(candidates,{minimumScore=0.35,maxResults=100}={}) {
  if(!Array.isArray(candidates)) throw new TypeError("Candidate array is required.");
  if(!finite(minimumScore)||minimumScore<0||minimumScore>1||!Number.isSafeInteger(maxResults)||maxResults<1) throw new RangeError("Ranking limits are invalid.");
  return Object.freeze(candidates.filter(item=>isRecord(item)&&finite(item.score)&&item.score>=minimumScore)
    .slice().sort((a,b)=>b.score-a.score||a.startMs-b.startMs).slice(0,maxResults)
    .map((item,rank)=>Object.freeze({...item,rank:rank+1})));
}
