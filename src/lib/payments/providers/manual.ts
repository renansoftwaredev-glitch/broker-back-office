// Manual: cash, a check or another offline payment, recorded by a person (payment_record_manual). It makes no link and receives no
// webhook, so a "Create a payment link" step with Manual as the default fails into its on_fail (NO_PAY_LINKS).
import { ProviderError } from "@/lib/automation/errors";
import type { PaymentProvider } from "../provider";

export const manualProvider: PaymentProvider = {
  key: "manual",
  async createLink() {
    throw new ProviderError("NO_PAY_LINKS", 400, false, null);
  },
  async parseWebhook() {
    return null;
  },
};
