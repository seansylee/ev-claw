/**
 * Account equity + buying power, for spec section 10's E0 freeze and
 * sizing bound. Verified live (read-only) on 2026-12-16: `get_accounts`
 * returns account metadata only (no equity) — exactly one account has
 * `agentic_allowed: true` (the one this integration can actually act on);
 * `get_portfolio({account_number})` for THAT account returns `total_value`
 * (treated as E0) and `buying_power.buying_power`, both STRING-encoded.
 */
import { callRobinhoodTool } from "../integrations/robinhood/mcpClient.js";

interface AccountsResponse {
  data?: { accounts?: Array<{ account_number: string; agentic_allowed?: boolean }> };
}

interface PortfolioResponse {
  data?: { total_value?: string; buying_power?: { buying_power?: string } };
}

export async function fetchAgenticAccountNumber(): Promise<string | undefined> {
  const result = (await callRobinhoodTool("get_accounts", {})) as AccountsResponse;
  return result?.data?.accounts?.find((a) => a.agentic_allowed)?.account_number;
}

export interface AccountEquity {
  equity: number;
  buyingPower: number;
}

export async function fetchAccountEquity(): Promise<AccountEquity | undefined> {
  const accountNumber = await fetchAgenticAccountNumber();
  if (!accountNumber) return undefined;

  const result = (await callRobinhoodTool("get_portfolio", { account_number: accountNumber })) as PortfolioResponse;
  const equity = result?.data?.total_value;
  const buyingPower = result?.data?.buying_power?.buying_power;
  if (equity === undefined || buyingPower === undefined) return undefined;

  return { equity: Number(equity), buyingPower: Number(buyingPower) };
}
