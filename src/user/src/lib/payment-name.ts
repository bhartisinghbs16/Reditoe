/** How a stored payment method reads on screen. */
const NAMES: Record<string, string> = {
  razorpay: "Online payment",
  cashfree: "Online payment",
  online: "Online payment",
  wallet: "Reditoe Money",
  cod: "Cash on Delivery",
  upi: "UPI",
};

export const paymentName = (method?: string) =>
  NAMES[(method ?? "").trim().toLowerCase()] ?? (method?.trim() || "Not recorded");

export const isCash = (method?: string) => (method ?? "").trim().toLowerCase() === "cod";
