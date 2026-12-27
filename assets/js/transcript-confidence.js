// ViralCut transcript confidence and review contract, Phase 5 Step 44.
// Confidence is advisory; it must never silently delete, rewrite, or approve transcript content.
export const TRANSCRIPT_CONFIDENCE_VERSION = 1;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);

export function createTranscriptConfidenceRequest({jobId,requestId,transcriptReference,modelId,modelVersion,lowConfidenceThreshold=0.55,reviewThreshold=0.8}={}) {
  if (![jobId,requestId,transcriptReference,modelId,modelVersion].every(isText)) throw new TypeError("Job/request IDs, transcript reference, and pinned confidence model identity are required.");
  if (![lowConfidenceThreshold,reviewThreshold].every(value=>finite(value)&&value>=0&&value<=1) || lowConfidenceThreshold>reviewThreshold) throw new RangeError("Confidence thresholds must be ordered values between 0 and 1.");
  return Object.freeze({contractVersion:TRANSCRIPT_CONFIDENCE_VERSION,jobId,requestId,transcriptReference,model:Object.freeze({id:modelId,version:modelVersion}),lowConfidenceThreshold,reviewThreshold,localOnly:true,networkRequired:false,realtimePlaybackRequired:false});
}

export function validateTranscriptConfidenceResult(result,request,transcriptWords) {
  const reasons=[];
  if(!isRecord(request)||request.contractVersion!==TRANSCRIPT_CONFIDENCE_VERSION) reasons.push("Matching versioned confidence request is required.");
  if(!isRecord(result)||result.contractVersion!==TRANSCRIPT_CONFIDENCE_VERSION) reasons.push("Versioned confidence result is required.");
  if(reasons.length) return Object.freeze({valid:false,reasons});
  if(result.jobId!==request.jobId||result.requestId!==request.requestId) reasons.push("Job/request identity mismatch.");
  if(result.transcriptReference!==request.transcriptReference) reasons.push("Confidence result references a different transcript.");
  if(result.model?.id!==request.model.id||result.model?.version!==request.model.version) reasons.push("Confidence model identity mismatch.");
  if(!Array.isArray(transcriptWords)||!Array.isArray(result.wordScores)||result.wordScores.length!==transcriptWords.length) reasons.push("Every transcript word must have exactly one confidence score.");
  if(Array.isArray(transcriptWords)&&Array.isArray(result.wordScores)&&transcriptWords.length===result.wordScores.length){
    for(let i=0;i<transcriptWords.length;i++){
      const word=transcriptWords[i],score=result.wordScores[i];
      if(!isRecord(word)||!isRecord(score)||score.wordIndex!==i||score.text!==word.text) reasons.push("Word confidence entries must match transcript word order and text.");
      if(!isRecord(score)||!finite(score.confidence)||score.confidence<0||score.confidence>1) reasons.push("Word confidence must be normalized from 0 to 1.");
      if(!isRecord(score)||!["model", "heuristic", "unavailable"].includes(score.source)) reasons.push("Confidence source must be identified.");
    }
  }
  if(result.localOnly!==true||result.networkUsed===true) reasons.push("Confidence analysis must be local and network-free.");
  if(result.realtimePlaybackRequired!==false) reasons.push("Confidence analysis must not require real-time playback.");
  if(result.transcriptModified===true) reasons.push("Confidence analysis must not modify transcript content.");
  return Object.freeze({valid:reasons.length===0,reasons});
}

export function buildTranscriptReviewQueue({words,wordScores,lowConfidenceThreshold=0.55,reviewThreshold=0.8}={}) {
  if(!Array.isArray(words)||!Array.isArray(wordScores)||words.length!==wordScores.length) throw new TypeError("Matching transcript words and confidence scores are required.");
  if(!finite(lowConfidenceThreshold)||!finite(reviewThreshold)||lowConfidenceThreshold<0||reviewThreshold>1||lowConfidenceThreshold>reviewThreshold) throw new RangeError("Invalid confidence thresholds.");
  const items=words.map((word,index)=>{
    const score=wordScores[index];
    if(!isRecord(word)||!isRecord(score)||score.wordIndex!==index||score.text!==word.text||!finite(score.confidence)||score.confidence<0||score.confidence>1) throw new TypeError("Word and confidence entries must match and contain valid scores.");
    const priority=score.confidence<lowConfidenceThreshold?"high":score.confidence<reviewThreshold?"normal":"none";
    return Object.freeze({wordIndex:index,text:word.text,confidence:score.confidence,source:score.source||"unavailable",priority,needsReview:priority!=="none",reason:priority==="high"?"Low recognition confidence":priority==="normal"?"Review recommended":"No confidence-based review flag"});
  });
  return Object.freeze({items:Object.freeze(items),reviewCount:items.filter(item=>item.needsReview).length,highPriorityCount:items.filter(item=>item.priority==="high").length,transcriptChanged:false});
}
