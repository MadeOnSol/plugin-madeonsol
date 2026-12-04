import type { Action } from "@elizaos/core";
export type SniperDeployRow = {
    mint?: string;
    deployer_wallet?: string;
    deployer_tier?: string | null;
    /** "unknown" | "succeeded" | "failed" | "unresolved" (API contract). */
    execution_status?: string | null;
};
/** Exported for tests: one feed row → one line, with its execution status. */
export declare function formatSniperDeployLine(d: SniperDeployRow, i: number): string;
export declare const sniperRecentAction: Action;
