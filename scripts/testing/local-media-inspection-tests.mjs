import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../../app/processing/worker-runtime.js", import.meta.url), "utf8");
const messages = [];
const scope = { postMessage: message => messages.push(message) };
vm.runInNewContext(source, { self: scope, Blob, VideoDecoder: undefined, AudioDecoder: undefined, AudioContext: undefined, OffscreenAudioContext: undefined });

function box(type, payload = []) {
  const bytes = new Uint8Array(8 + payload.length);
  new DataView(bytes.buffer).setUint32(0, bytes.length, false);
  bytes.set([...type].map(c => c.charCodeAt(0)), 4);
  bytes.set(payload, 8);
  return bytes;
}
function join(...parts) {
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}
const ftyp = box("ftyp", [0x69,0x73,0x6f,0x6d,0,0,0,0]);
const hdlr = new Uint8Array(20);
hdlr.set([... "hdlr"].map(c => c.charCodeAt(0)), 4);
hdlr.set([... "soun"].map(c => c.charCodeAt(0)), 16);
const moov = box("moov", hdlr);
const blob = new Blob([ftyp, moov], { type: "video/mp4" });
const job = { schemaVersion: 1, id: "inspect-1", source: { sizeBytes: blob.size, mimeType: "video/mp4" } };
scope.onmessage({ data: { type: "media-inspect", requestId: "inspect-1", job, blob } });
await new Promise(resolve => setTimeout(resolve, 0));
const completed = messages.find(message => message.type === "completed");
assert.ok(completed, "worker should complete local media inspection");
assert.equal(completed.result.container, "mp4");
assert.equal(completed.result.tracks.audio, true);
assert.equal(completed.result.tracks.audioIndex.available, false);
assert.match(completed.result.tracks.audioIndex.reason, /sample tables/);
assert.equal(completed.result.audioExtraction.available, false);
assert.match(completed.result.audioExtraction.reason, /demuxer/);
assert.equal(messages.filter(message => message.type === "progress").length, 3);
console.log("PASS: local MP4 signature, audio track handler, and extraction limitation inspection");


// Guardrails for compressed MP4 sample payload extraction.
assert.match(source, /async function extractMp4AudioPayload/);
assert.match(source, /inspectMp4AudioIndex\(moov, true\)/);
assert.match(source, /sample\.offset \+ sample\.size > blob\.size/);
assert.match(source, /268435456/);
assert.match(source, /new Blob\(parts, \{ type: "application\/octet-stream" \}\)/);
assert.match(source, /audio-sample-extract/);
console.log("PASS: local compressed-audio extraction safeguards are present");
