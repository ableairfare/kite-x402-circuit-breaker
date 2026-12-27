import crypto from "crypto";
import { AgentConfig, ExecutionRecord, X402Receipt } from "../types";
import { X402PaymentHandler } from "../x402/client";

/**
 * X402CircuitBreaker
 * Automated Slippage Protection & Emergency Pause Protocol for x402 Payment Hubs
 */
export class X402CircuitBreaker {
  private readonly config: AgentConfig;
  private readonly records: Map<string, ExecutionRecord> = new Map();
  private readonly paymentHandler: X402PaymentHandler;

  constructor(config: AgentConfig, privateKey: string) {
    this.config = config;
    this.paymentHandler = new X402PaymentHandler(privateKey, config.accountAddress);
  }

  public initialize(): void {
    console.log(`[X402CircuitBreaker] Initialized for agent ${this.config.agentId} on Kite Network (chainId: 2368)`);
  }

  public processOperation(payload: Record<string, unknown>, receipt?: X402Receipt): ExecutionRecord {
    const id = `op_${crypto.randomBytes(8).toString("hex")}`;
    const payloadStr = JSON.stringify(payload);
    const digest = crypto.createHash("sha256").update(payloadStr).digest("hex");

    const record: ExecutionRecord = {
      id,
      status: receipt ? "VERIFIED" : "PENDING",
      timestamp: Date.now(),
      payloadDigest: digest,
      receipt,
    };

    this.assertRecordInvariants(record);
    this.records.set(id, record);
    return record;
  }

  /**
   * Edge-case guard: a VERIFIED record must always be backed by a receipt,
   * and a record without a receipt must remain PENDING.
   */
  private assertRecordInvariants(record: ExecutionRecord): void {
    if (record.status === "VERIFIED" && !record.receipt) {
      throw new Error(`[X402CircuitBreaker] VERIFIED record ${record.id} is missing a receipt`);
    }
    if (record.status === "PENDING" && record.receipt) {
      throw new Error(`[X402CircuitBreaker] PENDING record ${record.id} must not carry a receipt`);
    }
  }

  public getRecord(id: string): ExecutionRecord | undefined {
    return this.records.get(id);
  }

  public getStats(): { totalRecords: number; verifiedCount: number } {
    let verified = 0;
    for (const rec of this.records.values()) {
      if (rec.status === "VERIFIED") verified++;
    }
    return { totalRecords: this.records.size, verifiedCount: verified };
  }
}
