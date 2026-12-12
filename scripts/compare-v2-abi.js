const fs = require("fs");
const path = require("path");

function normalize(abi) {
  const entries = Array.isArray(abi) ? abi : abi.abi;
  if (!Array.isArray(entries)) throw new Error("ABI JSON must be an array or contain an abi array");
  return entries.map((item) => JSON.stringify(item)).sort();
}

const pairs = [
  ["MarketFactoryV2", "artifacts/contracts/MarketFactoryV2.sol/MarketFactoryV2.json", "apm-v4/src/contract/MarketFactoryV2.json"],
  ["PredictionMarketV2", "artifacts/contracts/PredictionMarketV2.sol/PredictionMarketV2.json", "apm-v4/src/contract/PredictionMarketV2.json"],
];

let failed = false;
for (const [name, generatedPath, referencePath] of pairs) {
  const generated = JSON.parse(fs.readFileSync(generatedPath, "utf8"));
  const reference = JSON.parse(fs.readFileSync(referencePath, "utf8"));
  const a = normalize(generated.abi);
  const b = normalize(reference);
  const same = a.length === b.length && a.every((entry, index) => entry === b[index]);
  console.log(`${name}: ${same ? "MATCH" : "MISMATCH"} (generated ${a.length} entries; V4 ${b.length} entries)`);
  if (!same) failed = true;
}
if (failed) process.exit(1);
