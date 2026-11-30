// Run from the project root. Streams historical and current reports without loading images into the summary.
import fs from 'node:fs';
import readline from 'node:readline';
const catalog = JSON.parse(fs.readFileSync(new URL('../src/data/taffyIssues.json', import.meta.url)));
const groups = new Map();
let line = 0, invalidLines = 0;
const file = process.argv[2] || '.taffy/findings.jsonl';
for await (const text of readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity })) {
  line++;
  let event;
  try { event = JSON.parse(text); } catch { invalidLines++; continue; }
  const [code, inspect, guidance] = catalog[event.reason] || [event.code || 'UNKNOWN', null, event.reason];
  const key = JSON.stringify([code, event.target]);
  const group = groups.get(key) || { code, target: event.target, inspect, guidance, count: 0, latestLine: 0, latestImageLine: null };
  group.count++;
  group.latestLine = line;
  if (event.screenshot) group.latestImageLine = line;
  groups.set(key, group);
}
console.log(JSON.stringify({ file, invalidLines, findings: [...groups.values()].sort((a,b) => b.count - a.count) }, null, 2));
