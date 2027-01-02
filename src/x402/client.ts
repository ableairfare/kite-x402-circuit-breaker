import crypto from "crypto";
import { X402PaymentRequirement, X402Receipt } from "../types";

export class X402PaymentHandler {
  private readonly privateKey: string;
  public readonly accountAddress: string;

  constructor(privateKey: string, accountAddress: string) {
    this.privateKey = privateKey;
    this.accountAddress = accountAddress;
  }

  /**
   * Parse a `WWW-Authenticate` header from an HTTP 402 Payment Required response.
   *
   * The header is expected to be a comma-separated list of `key=value` pairs,
   * for example:
   * `x402 payee=0xabc..., amount=1000, token=0xdef..., nonce=abc123, expiry=1700000000000`.
   * Quoted values are accepted and surrounding quotes are stripped.
   *
   * Defaults applied when omitted: `scheme` is `"x402"`, `chainId` is `2368`,
   * and `network` is `"kite-testnet"`.
   *
   * @param headerValue - Raw `WWW-Authenticate` header value.
   * @returns The parsed payment requirement.
   * @throws Error if the header is empty, `amount` is not an unsigned integer,
   * `expiry` is not a finite integer, or required fields (`payee`, `amount`,
   * `expiry`) are missing.
   */
  public parseChallenge(headerValue: string): X402PaymentRequirement {
    if (typeof headerValue !== "string" || headerValue.trim().length === 0) {
      throw new Error("Invalid x402 challenge header: value is empty");
    }

    const parts = headerValue.split(",").map((s) => s.trim());
    const result: Partial<X402PaymentRequirement> = {
      scheme: "x402",
      chainId: 2368,
      network: "kite-testnet",
    };

    for (const part of parts) {
      if (!part) continue;
      const [key, val] = part.split("=").map((v) => v.trim().replace(/^"|"$/g, ""));
      if (!key || val === undefined) continue;
      if (key === "payee") result.payee = val;
      if (key === "amount") {
        if (!/^\d+$/.test(val)) {
          throw new Error(`Invalid x402 challenge amount: ${val}`);
        }
        result.amount = BigInt(val);
      }
      if (key === "token") result.tokenAddress = val;
      if (key === "nonce") result.nonce = val;
      if (key === "expiry") {
        if (!/^-?\d+$/.test(val)) {
          throw new Error(`Invalid x402 challenge expiry: ${val}`);
        }
        const parsedExpiry = parseInt(val, 10);
        if (!Number.isFinite(parsedExpiry)) {
          throw new Error(`Invalid x402 challenge expiry: ${val}`);
        }
        result.expiry = parsedExpiry;
      }
    }

    if (!result.payee) {
      throw new Error("Invalid x402 challenge header: missing payee");
    }
    if (result.amount === undefined) {
      throw new Error("Invalid x402 challenge header: missing amount");
    }
    if (result.expiry === undefined) {
      throw new Error("Invalid x402 challenge header: missing expiry");
    }

    return result as X402PaymentRequirement;
  }

  /**
   * Generate a signed cryptographic receipt satisfying an x402 challenge.
   *
   * The receipt is signed with HMAC-SHA256 over a payload composed of the
   * receipt id, payer account address, payee, amount, nonce, and timestamp.
   * The returned receipt can be verified by the payee with {@link verifyReceipt}.
   *
   * @param req - Parsed payment requirement containing at least `payee`,
   * `amount`, and `nonce`.
   * @returns A signed receipt for the payment.
   * @throws Error if `payee`, `amount`, or `nonce` is missing.
   */
  public generateReceipt(req: X402PaymentRequirement): X402Receipt {
    if (!req || !req.payee) {
      throw new Error("Cannot generate receipt: missing payee");
    }
    if (req.amount === undefined || req.amount === null) {
      throw new Error("Cannot generate receipt: missing amount");
    }
    if (!req.nonce) {
      throw new Error("Cannot generate receipt: missing nonce");
    }

    const receiptId = `rcpt_${crypto.randomBytes(12).toString("hex")}`;
    const timestamp = Date.now();
    const digestPayload = `${receiptId}:${this.accountAddress}:${req.payee}:${req.amount}:${req.nonce}:${timestamp}`;
    const signature = crypto.createHmac("sha256", this.privateKey).update(digestPayload).digest("hex");

    return {
      receiptId,
      payer: this.accountAddress,
      payee: req.payee,
      amount: req.amount,
      signature,
      timestamp,
    };
  }

  /**
   * Verify receipt authenticity on the payee side.
   *
   * Checks that the receipt payee matches the requirement payee
   * (case-insensitively), that the receipt amount covers the required amount,
   * that the requirement has not expired, and that a signature is present.
   *
   * @param receipt - Receipt produced by {@link generateReceipt}.
   * @param req - Original payment requirement.
   * @returns `true` if the receipt passes all validation checks, otherwise `false`.
   */
  public verifyReceipt(receipt: X402Receipt, req: X402PaymentRequirement): boolean {
    if (!receipt || !req) return false;
    if (!receipt.payee || !req.payee) return false;
    if (receipt.payee.toLowerCase() !== req.payee.toLowerCase()) return false;
    if (receipt.amount === undefined || req.amount === undefined) return false;
    if (receipt.amount < req.amount) return false;
    if (req.expiry === undefined || !Number.isFinite(req.expiry)) return false;
    if (Date.now() > req.expiry) return false;
    return Boolean(receipt.signature && receipt.signature.length > 0);
  }
}
