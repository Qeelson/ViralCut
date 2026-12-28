import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../../app/processing/worker-runtime.js", import.meta.url), "utf8");
const messages = [];
const scope = { postMessage: message => messages.push(message) };
vm.runInNewContext(source, { self: scope, Blob });
const blob = new Blob(["video sample"], { type: "video/mp4" });
scope.onmessage({ data: { type: "source-preflight", requestId: "test-1",
  job: { schemaVersion: 1, id: "job-1", source: { sizeBytes: blob.size, mimeType: "video/mp4" } }, blob } });
await new Promise(resolve => setTimeout(resolve, 0));
assert.deepEqual(messages.map(message => message.type), ["progress", "progress", "completed"]);
assert.equal(messages.at(-1).result.ready, true);
assert.equal(messages.at(-1).result.sampleBytesRead, blob.size);

messages.length = 0;
scope.onmessage({ data: { type: "source-preflight", requestId: "test-2",
  job: { schemaVersion: 1, id: "job-2", source: { sizeBytes: blob.size + 1, mimeType: "video/mp4" } }, blob } });
await new Promise(resolve => setTimeout(resolve, 0));
assert.equal(messages.at(-1).type, "error");
assert.match(messages.at(-1).message, /size does not match/);
console.log("PASS: ViralCut local worker preflight success and mismatch handling");
