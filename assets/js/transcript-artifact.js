// ViralCut durable transcript artifact and Phase 5 integration boundary, Step 45.
// Serializes validated transcript outputs through an injected local artifact store.
export const TRANSCRIPT_ARTIFACT_VERSION = 1;
const isRecord=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const isText=value=>typeof value==="string"&&value.trim().length>0;
const finite=value=>Number.isFinite(value);

export function createTranscriptArtifact({request,transcriptionResult,rawText,formattedText=null,wordTimestamps=[],speakerSegments=[],confidenceScores=[],languageSource="user_selection",warnings=[]}={}) {
  if(!isRecord(request)||request.contractVersion!==1||!isRecord(transcriptionResult)) throw new TypeError("A validated transcription request and result are required.");
  if(transcriptionResult.jobId!==request.jobId||transcriptionResult.requestId!==request.requestId) throw new Error("Transcript result does not belong to this job/request.");
  if(!["completed","completed_with_warnings","no_speech"].includes(transcriptionResult.status)) throw new Error("Only completed or no-speech transcripts can be packaged.");
  if(!isText(rawText)&&transcriptionResult.status!=="no_speech") throw new TypeError("Raw transcript text is required.");
  if(formattedText!==null&&!isText(formattedText)) throw new TypeError("Formatted text must be non-empty when supplied.");
  if(!Array.isArray(wordTimestamps)||!Array.isArray(speakerSegments)||!Array.isArray(confidenceScores)||!Array.isArray(warnings)) throw new TypeError("Transcript metadata collections must be arrays.");
  for(const word of wordTimestamps) if(!isRecord(word)||!isText(word.text)||!finite(word.startMs)||!finite(word.endMs)||word.startMs<0||word.endMs<=word.startMs) throw new TypeError("Invalid source-time word timestamp.");
  for(const segment of speakerSegments) if(!isRecord(segment)||!finite(segment.startMs)||!finite(segment.endMs)||segment.startMs<0||segment.endMs<=segment.startMs||(segment.speakerId!==null&&!isText(segment.speakerId))) throw new TypeError("Invalid source-time speaker segment.");
  for(const score of confidenceScores) if(!isRecord(score)||!Number.isSafeInteger(score.wordIndex)||score.wordIndex<0||!finite(score.confidence)||score.confidence<0||score.confidence>1) throw new TypeError("Invalid word confidence entry.");
  return Object.freeze({
    artifactVersion:TRANSCRIPT_ARTIFACT_VERSION,
    artifactType:"viralcut.transcript",
    jobId:request.jobId,
    requestId:request.requestId,
    source:Object.freeze({audioArtifactReference:request.audioArtifactReference,timestampManifestReference:request.timestampManifestReference}),
    transcription:Object.freeze({status:transcriptionResult.status,language:transcriptionResult.language||request.language,task:request.task,model:Object.freeze({...transcriptionResult.model})}),
    rawText:rawText||"",
    formattedText,
    wordTimestamps:Object.freeze(wordTimestamps.map(item=>Object.freeze({...item}))),
    speakerSegments:Object.freeze(speakerSegments.map(item=>Object.freeze({...item}))),
    confidenceScores:Object.freeze(confidenceScores.map(item=>Object.freeze({...item}))),
    languageSource,
    warnings:Object.freeze([...new Set([...warnings,...(transcriptionResult.warnings||[])].filter(isText))]),
    localOnly:true,
    createdAt:new Date().toISOString()
  });
}

export function validateTranscriptArtifact(artifact,{jobId,audioArtifactReference,timestampManifestReference}={}) {
  const reasons=[];
  if(!isRecord(artifact)||artifact.artifactVersion!==TRANSCRIPT_ARTIFACT_VERSION||artifact.artifactType!=="viralcut.transcript") reasons.push("Unsupported transcript artifact format.");
  if(reasons.length)return Object.freeze({valid:false,reasons});
  if(artifact.jobId!==jobId)reasons.push("Transcript artifact job identity mismatch.");
  if(artifact.source?.audioArtifactReference!==audioArtifactReference||artifact.source?.timestampManifestReference!==timestampManifestReference)reasons.push("Transcript artifact source references mismatch.");
  if(!isText(artifact.requestId)||!isRecord(artifact.transcription)||!["completed","completed_with_warnings","no_speech"].includes(artifact.transcription.status))reasons.push("Transcript artifact metadata is incomplete.");
  if(typeof artifact.rawText!=="string"||(artifact.formattedText!==null&&!isText(artifact.formattedText)))reasons.push("Raw or formatted transcript text is invalid.");
  if(!Array.isArray(artifact.wordTimestamps)||!Array.isArray(artifact.speakerSegments)||!Array.isArray(artifact.confidenceScores)||!Array.isArray(artifact.warnings))reasons.push("Transcript artifact collections are invalid.");
  if(artifact.localOnly!==true)reasons.push("Transcript artifact must be local-only.");
  return Object.freeze({valid:reasons.length===0,reasons});
}

export async function persistTranscriptArtifact({artifact,artifactStore,signal}={}) {
  if(!isRecord(artifact)||artifact.artifactVersion!==TRANSCRIPT_ARTIFACT_VERSION)throw new TypeError("A versioned transcript artifact is required.");
  if(!isRecord(artifactStore)||typeof artifactStore.writeTemporary!=="function"||typeof artifactStore.commit!=="function"||typeof artifactStore.read!=="function")throw new TypeError("A durable local artifact store with writeTemporary, commit, and read is required.");
  if(signal?.aborted)throw new DOMException("Transcript persistence cancelled.","AbortError");
  const serialized=JSON.stringify(artifact);
  const temporary=await artifactStore.writeTemporary({jobId:artifact.jobId,artifactType:"transcript",content:serialized,signal});
  if(!isText(temporary?.reference))throw new Error("Artifact store did not return a temporary artifact reference.");
  if(signal?.aborted)throw new DOMException("Transcript persistence cancelled.","AbortError");
  const committed=await artifactStore.commit({temporaryReference:temporary.reference,jobId:artifact.jobId,artifactType:"transcript",signal});
  if(!isText(committed?.reference))throw new Error("Artifact store did not return a committed reference.");
  const reopened=await artifactStore.read({reference:committed.reference,signal});
  const reopenedText=typeof reopened==="string"?reopened:reopened?.content;
  if(reopenedText!==serialized)throw new Error("Committed transcript failed read-back verification.");
  return Object.freeze({reference:committed.reference,byteLength:new TextEncoder().encode(serialized).byteLength,verified:true,localOnly:true});
}
