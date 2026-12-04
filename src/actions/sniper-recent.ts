import type { Action, IAgentRuntime, Memory, State, HandlerCallback } from "@elizaos/core";
import { MadeOnSolClient } from "../client.js";
import { MADEONSOL_CLIENT_KEY } from "../index.js";

function getClient(runtime: IAgentRuntime): MadeOnSolClient {
  return ((runtime as unknown as Record<string, unknown>)[MADEONSOL_CLIENT_KEY] as MadeOnSolClient) ?? new MadeOnSolClient();
}

export type SniperDeployRow = {
  mint?: string;
  deployer_wallet?: string;
  deployer_tier?: string | null;
  /** "unknown" | "succeeded" | "failed" | "unresolved" (API contract). */
  execution_status?: string | null;
};

const EXECUTION_LABEL: Record<string, string> = {
  succeeded: "succeeded",
  failed: "FAILED (create attempt did not execute)",
  unresolved: "execution unresolved",
  unknown: "execution unknown",
};

/** Exported for tests: one feed row → one line, with its execution status. */
export function formatSniperDeployLine(d: SniperDeployRow, i: number): string {
  const status = d.execution_status ? EXECUTION_LABEL[d.execution_status] ?? `execution ${d.execution_status}` : "execution unknown";
  return `${i + 1}. ${d.mint?.slice(0, 8)}… — deployer ${d.deployer_wallet?.slice(0, 8)}… (${d.deployer_tier ?? "unranked"}) — ${status}`;
}

export const sniperRecentAction: Action = {
  name: "GET_SNIPER_RECENT",
  description:
    "Get early Solana deploy instruction observations from MadeOnSol (ShredPrism), newest first, with deployer reputation (filter by deployer_tier or your watchlist). Execution is initially unknown and there is no guaranteed lead time. ULTRA/BUSINESS/ENTERPRISE API key required.",
  similes: ["sniper feed", "recent deploys", "new pump.fun launches", "elite deployer launches", "fresh deploys"],

  validate: async (_runtime: IAgentRuntime, message: Memory): Promise<boolean> => {
    const text = message.content?.text || "";
    return /\b(sniper|recent deploy|new launch|fresh deploy|elite deployer)/i.test(text);
  },

  handler: async (
    runtime: IAgentRuntime,
    _message: Memory,
    _state?: State,
    _options?: unknown,
    callback?: HandlerCallback,
  ) => {
    const client = getClient(runtime);
    const result = await client.getSniperRecent({ limit: 10 });
    if (result.error) {
      callback?.({ text: result.status === 402
        ? "Authentication required. Set MADEONSOL_API_KEY — free at https://madeonsol.com/pricing — or SVM_PRIVATE_KEY."
        : `Error: ${result.error}` });
      return undefined;
    }
    const data = result.data as { deploys?: SniperDeployRow[] } | undefined;
    const deploys = data?.deploys ?? [];
    if (deploys.length === 0) {
      callback?.({ text: "No recent sniper deploys found." });
      return undefined;
    }
    // One line per observed create attempt (never merged per mint): a failed attempt
    // must be recognisable as failed, not read as another launch of the same token.
    const lines = deploys.slice(0, 10).map((d, i) => formatSniperDeployLine(d, i));
    callback?.({ text: `Recent sniper deploys:\n${lines.join("\n")}`, content: { ...data } });
    return undefined;
  },

  examples: [
    [
      { name: "user1", content: { text: "Show me recent elite deployer launches" } },
      { name: "assistant", content: { text: "Here are the most recent deploys from tracked deployers..." } },
    ],
  ] as Action["examples"],
};
