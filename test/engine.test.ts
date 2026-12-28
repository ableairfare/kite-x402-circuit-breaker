import assert from "assert";
import { X402CircuitBreaker } from "../src/core/engine";
import { X402PaymentHandler } from "../src/x402/client";
import { X402PaymentRequirement } from "../src/types";

/**
 * End-to-end test suite for kite-x402-circuit-breaker.
 *
 * Exercises the two core components:
 *  - {@link X402CircuitBreaker}: operation lifecycle (PENDING -> VERIFIED) and
 *    aggregate statistics via `getStats()`.
 *  - {@link X402PaymentHandler}: deterministic receipt generation and the
 *    verification rules that guard against expired requirements and payer
 *    mismatches.
 *
 * The suite is intentionally dependency-free (plain `assert` + a synchronous
 * runner) so it can be executed directly with `ts-node` or a compiled entry
 * point without a test framework.
 */
function runTests() {
  console.log("Running test suite for kite-x402-circuit-breaker...");

  // Shared configuration used by both the engine and the payment handler.
  // `settlementThreshold` is expressed in the smallest token unit (bigint).
  const config = {
    agentId: "test-agent-001",
    accountAddress: "0x1111111111111111111111111111111111111111",
    rpcEndpoint: "https://rpc-testnet.gokite.ai",
    settlementThreshold: 1000000n,
    timeoutMs: 5000,
  };

  const engine = new X402CircuitBreaker(config, "mock-private-key-12345");
  engine.initialize();

  // Test 1: Operation processing.
  // An operation submitted without a receipt must be recorded as PENDING and
  // receive a generated identifier prefixed with "op_".
  const op = engine.processOperation({ action: "test_inference", query: "kite-protocol" });
  assert.strictEqual(op.status, "PENDING");
  assert.ok(op.id.startsWith("op_"));

  // Test 2: x402 receipt generation & verification.
  // A receipt generated for a valid, unexpired requirement must carry the
  // configured account as its payer and pass verification.
  const handler = new X402PaymentHandler("test-key", config.accountAddress);
  const requirement: X402PaymentRequirement = {
    scheme: "x402",
    network: "kite-testnet",
    chainId: 2368,
    payee: "0x2222222222222222222222222222222222222222",
    amount: 500000n,
    tokenAddress: "0x0000000000000000000000000000000000000000",
    nonce: "nonce-9988",
    expiry: Date.now() + 60000,
  };

  const receipt = handler.generateReceipt(requirement);
  assert.strictEqual(receipt.payer, config.accountAddress);
  assert.ok(handler.verifyReceipt(receipt, requirement));

  // Test 2b: Expired requirement must fail verification.
  // Verification must reject any requirement whose `expiry` timestamp is in
  // the past, regardless of a well-formed receipt.
  const expiredRequirement: X402PaymentRequirement = {
    ...requirement,
    nonce: "nonce-expired-0001",
    expiry: Date.now() - 1000,
  };
  const expiredReceipt = handler.generateReceipt(expiredRequirement);
  assert.strictEqual(
    handler.verifyReceipt(expiredReceipt, expiredRequirement),
    false,
    "verifyReceipt should reject requirements whose expiry has passed"
  );

  // Test 2c: Receipt with mismatched payer must fail verification.
  // The receipt's `payer` must match the account configured on the handler;
  // a tampered payer address must be rejected.
  const mismatchedPayerReceipt = {
    ...receipt,
    payer: "0x3333333333333333333333333333333333333333",
  };
  assert.strictEqual(
    handler.verifyReceipt(mismatchedPayerReceipt, requirement),
    false,
    "verifyReceipt should reject receipts whose payer does not match the configured account"
  );

  // Test 3: Verified operation processing.
  // Supplying a valid receipt transitions the operation to VERIFIED.
  const verifiedOp = engine.processOperation({ action: "paid_execution" }, receipt);
  assert.strictEqual(verifiedOp.status, "VERIFIED");

  // Test 4: Aggregate statistics reflect both recorded operations, with only
  // the receipt-backed one counted as verified.
  const stats = engine.getStats();
  assert.strictEqual(stats.totalRecords, 2);
  assert.strictEqual(stats.verifiedCount, 1);

  console.log("✅ All kite-x402-circuit-breaker test assertions passed successfully!");
}

runTests();
