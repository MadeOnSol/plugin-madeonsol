import { SolanaPaymentBudget, createSolanaPaidFetch, solanaPaymentPolicyFromConfig } from "./solana-payment.js";

/** Every setting wallet payments need, besides SVM_PRIVATE_KEY itself. */
export const X402_PAYMENT_SETTINGS = ["X402_PAY_TO", "X402_FEE_PAYER", "X402_MAX_AMOUNT_ATOMIC", "X402_MAX_TOTAL_AMOUNT_ATOMIC", "SVM_RPC_URL"] as const;

export interface X402PaymentSetup {
  /** Paying fetch, only when every setting is present and valid. */
  fetchFn?: typeof fetch;
  /** One warning when wallet payments stay off; never contains a setting's value. */
  warning?: string;
}

/**
 * Wallet mode never stops the plugin from loading. Automatic payment is switched
 * on only when SVM_PRIVATE_KEY and all five payment settings are present and
 * valid; otherwise the plugin loads without a paying fetch and the caller logs
 * the single warning returned here.
 */
export async function setupX402Payments(
  privateKey: string, get: (key: string) => string | undefined, baseUrl: string,
): Promise<X402PaymentSetup> {
  const missing = X402_PAYMENT_SETTINGS.filter(name => !get(name));
  const disabled = "x402 wallet payments are disabled; the plugin is loaded and API calls answer without paying.";
  if (missing.length) {
    return { warning: `${disabled} Missing setting${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}. Set all of ${X402_PAYMENT_SETTINGS.join(", ")} to enable automatic payments, or use MADEONSOL_API_KEY.` };
  }
  try {
    const budget = new SolanaPaymentBudget(solanaPaymentPolicyFromConfig(get));
    return { fetchFn: await createSolanaPaidFetch(privateKey, budget, baseUrl) };
  } catch (err) {
    // Policy errors name the problem, never the value. Anything else (key decoding,
    // a missing optional signing dependency) is reported generically.
    const message = err instanceof Error && err.message.startsWith("Solana payment policy:")
      ? err.message
      : "SVM_PRIVATE_KEY could not be loaded or a signing dependency (@x402/core, @x402/svm, @solana/kit, @scure/base) is missing";
    return { warning: `${disabled} Invalid payment configuration: ${message}.` };
  }
}
