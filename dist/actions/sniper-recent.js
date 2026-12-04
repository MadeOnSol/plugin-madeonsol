import { MadeOnSolClient } from "../client.js";
import { MADEONSOL_CLIENT_KEY } from "../index.js";
function getClient(runtime) {
    return runtime[MADEONSOL_CLIENT_KEY] ?? new MadeOnSolClient();
}
export const sniperRecentAction = {
    name: "GET_SNIPER_RECENT",
    description: "Get early Solana deploy instruction observations from MadeOnSol (ShredPrism), newest first, with deployer reputation (filter by deployer_tier or your watchlist). Execution is initially unknown and there is no guaranteed lead time. ULTRA/BUSINESS/ENTERPRISE API key required.",
    similes: ["sniper feed", "recent deploys", "new pump.fun launches", "elite deployer launches", "fresh deploys"],
    validate: async (_runtime, message) => {
        const text = message.content?.text || "";
        return /\b(sniper|recent deploy|new launch|fresh deploy|elite deployer)/i.test(text);
    },
    handler: async (runtime, _message, _state, _options, callback) => {
        const client = getClient(runtime);
        const result = await client.getSniperRecent({ limit: 10 });
        if (result.error) {
            callback?.({ text: result.status === 402
                    ? "Authentication required. Set MADEONSOL_API_KEY — free at https://madeonsol.com/pricing — or SVM_PRIVATE_KEY."
                    : `Error: ${result.error}` });
            return undefined;
        }
        const data = result.data;
        const deploys = data?.deploys ?? [];
        if (deploys.length === 0) {
            callback?.({ text: "No recent sniper deploys found." });
            return undefined;
        }
        const lines = deploys.slice(0, 10).map((d, i) => `${i + 1}. ${d.mint?.slice(0, 8)}… — deployer ${d.deployer_wallet?.slice(0, 8)}… (${d.deployer_tier ?? "unranked"})`);
        callback?.({ text: `Recent sniper deploys:\n${lines.join("\n")}`, content: { ...data } });
        return undefined;
    },
    examples: [
        [
            { name: "user1", content: { text: "Show me recent elite deployer launches" } },
            { name: "assistant", content: { text: "Here are the most recent deploys from tracked deployers..." } },
        ],
    ],
};
