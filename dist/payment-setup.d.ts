/** Every setting wallet payments need, besides SVM_PRIVATE_KEY itself. */
export declare const X402_PAYMENT_SETTINGS: readonly ["X402_PAY_TO", "X402_FEE_PAYER", "X402_MAX_AMOUNT_ATOMIC", "X402_MAX_TOTAL_AMOUNT_ATOMIC", "SVM_RPC_URL"];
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
export declare function setupX402Payments(privateKey: string, get: (key: string) => string | undefined, baseUrl: string): Promise<X402PaymentSetup>;
