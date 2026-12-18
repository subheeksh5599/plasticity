// The deployed policy's ids, read from the deploy script's record at build time.
// Until the policy is deployed the record does not exist and every page says so.
type Record = { network: string; policy?: string; account?: string; deployedLedger?: number; token?: string };

const found = import.meta.glob<{ default: Record }>("../../../deployments.testnet.json", { eager: true });
const first = Object.values(found)[0]?.default;

export const deployment: Record | null = first && first.policy ? first : null;
