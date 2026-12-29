/**
 * Core Type Definitions for kite-x402-circuit-breaker
 * Compatible with KiteAI x402 Protocol Specifications (eip155:2368)
 *
 * This module contains the shared data contracts used across the library:
 *
 * - {@link X402PaymentRequirement} — what a payee advertises and a payer must settle.
 * - {@link X402Receipt} — proof that a payment was settled, verified by the hub.
 * - {@link AgentConfig} — per-agent runtime configuration for the circuit breaker.
 * - {@link ExecutionRecord} — append-only audit trail of execution attempts.
 *
 * Typical flow:
 * 1. A payee publishes an `X402PaymentRequirement` (single-use, bounded by `expiry`).
 * 2. The payer settles the payment and produces an `X402Receipt`.
 * 3. The hub verifies the receipt against the requirement, records an
 *    `ExecutionRecord`, and accumulates spend against the agent's
 *    `settlementThreshold` to decide whether to trip the circuit breaker.
 *
 * All monetary amounts are `bigint` values expressed in the smallest unit of the
 * relevant token (e.g. wei); this library performs no decimal scaling. All
 * timestamps are Unix timestamps in **seconds**, while timeouts are in
 * **milliseconds**.
 */

/**
 * Payment requirement advertised by an x402 payee, describing what a payer
 * must settle in order to access a protected resource.
 *
 * A requirement is single-use: `nonce` uniquely identifies it and `expiry`
 * bounds the window in which a matching receipt will be accepted.
 *
 * Invariants consumers should enforce:
 * - `chainId` must agree with `network` (e.g. 2368 for `kite-testnet`).
 * - `amount` must be a positive integer.
 * - `expiry` is compared against the current time at verification; expired
 *   requirements are rejected.
 */
export interface X402PaymentRequirement {
  /** Payment scheme identifier. Always `"x402"` for this protocol. */
  scheme: "x402";
  /** Target Kite network the payment must be settled on. */
  network: "kite-testnet" | "kite-mainnet";
  /**
   * EIP-155 chain ID matching `network` (2368 for Kite Testnet).
   * Consumers should reject requirements where this disagrees with `network`.
   */
  chainId: number; // 2368 for Kite Testnet
  /** Recipient address that receives the settled funds. */
  payee: string;
  /**
   * Amount due, expressed in the smallest unit of `tokenAddress` (e.g. wei).
   * Must be a positive integer; no decimal scaling is applied by this library.
   */
  amount: bigint;
  /** Contract address of the ERC-20 token used for settlement. */
  tokenAddress: string;
  /** Unique per-requirement nonce used to prevent payment replay. */
  nonce: string;
  /**
   * Unix timestamp (seconds) after which this requirement is no longer valid.
   * Compared against the current time at verification; expired requirements fail.
   */
  expiry: number;
}

/**
 * Proof of a settled x402 payment, produced by the payer and verified by the hub.
 *
 * Receipts are matched to their originating requirement by `receiptId` and are
 * treated as idempotent: re-verifying the same receipt must not double-count
 * spend against the circuit breaker threshold.
 *
 * Verification should confirm that `payer`, `payee`, and `amount` match the
 * originating requirement, and that `signature` authenticates the payer over
 * the receipt payload.
 */
export interface X402Receipt {
  /** Unique identifier of this receipt, used for idempotent verification. */
  receiptId: string;
  /** Address of the account that funded the payment. */
  payer: string;
  /** Address of the account that received the payment. */
  payee: string;
  /** Settled amount, in the smallest unit of the payment token (e.g. wei). */
  amount: bigint;
  /** Signature over the receipt payload, used to authenticate the payer. */
  signature: string;
  /** Unix timestamp (seconds) at which the receipt was created. */
  timestamp: number;
  /**
   * Block number in which the payment was included, when known.
   * Omitted for receipts that have not yet been observed on-chain.
   */
  blockNumber?: number;
}

/**
 * Runtime configuration for a single payment agent managed by the circuit breaker.
 *
 * One config instance corresponds to one agent; the breaker tracks cumulative
 * spend per `agentId` and trips once `settlementThreshold` is reached.
 *
 * Once tripped, the breaker rejects further payment attempts for the agent until
 * it is explicitly reset, and those attempts are recorded with status `FAILED`.
 */
export interface AgentConfig {
  /** Stable identifier for the agent, used in logs and execution records. */
  agentId: string;
  /** On-chain address the agent uses to sign and settle payments. */
  accountAddress: string;
  /** JSON-RPC endpoint used to submit and verify settlements. */
  rpcEndpoint: string;
  /**
   * Cumulative spend (in base token units) that triggers the circuit breaker.
   * Compared against the sum of verified receipt amounts for this agent.
   *
   * The breaker trips when cumulative spend is greater than or equal to this
   * threshold; set to `0n` to trip on the first verified settlement.
   */
  settlementThreshold: bigint;
  /**
   * Maximum time (milliseconds) to wait for a settlement before timing out.
   * Timed-out attempts are recorded with status `FAILED`.
   */
  timeoutMs: number;
}

/**
 * Audit record for a single payment execution attempt.
 *
 * Records are append-only and keyed by `id`; `receipt` is populated only after
 * the attempt transitions to `VERIFIED`. Records with status `FAILED` never
 * carry a receipt and must not contribute to cumulative spend.
 */
export interface ExecutionRecord {
  /** Unique identifier for this execution attempt. */
  id: string;
  /**
   * Current lifecycle state:
   * - `PENDING`: submitted, awaiting verification.
   * - `VERIFIED`: receipt validated and settlement confirmed.
   * - `FAILED`: attempt aborted, timed out, or rejected by the circuit breaker.
   */
  status: "PENDING" | "VERIFIED" | "FAILED";
  /** Unix timestamp (seconds) at which the execution was recorded. */
  timestamp: number;
  /** Hex digest of the request payload, used to detect tampering and dedupe. */
  payloadDigest: string;
  /** Verified receipt, present once the execution reaches `VERIFIED`. */
  receipt?: X402Receipt;
}
