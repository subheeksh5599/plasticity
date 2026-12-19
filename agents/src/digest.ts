// The sha256 of the network's frozen hidden layers, in the byte layout experiments/net.py defines.
// The contract reports the same digest from `model()`; the audit and the deployment check compare them.
import { createHash } from "node:crypto";
import { L1_BIAS, L1_NEG, L1_POS, L2_BIAS, L2_NEG, L2_POS } from "./net.ts";

export function frozenDigest() {
  const parts: Buffer[] = [];
  for (const v of [...L1_POS, ...L1_NEG, ...L2_POS, ...L2_NEG]) { const b = Buffer.alloc(8); b.writeBigUInt64LE(v); parts.push(b); }
  for (const v of [...L1_BIAS, ...L2_BIAS]) { const b = Buffer.alloc(4); b.writeInt32LE(v); parts.push(b); }
  return createHash("sha256").update(Buffer.concat(parts)).digest("hex");
}
