import AsyncStorage from "@react-native-async-storage/async-storage";
import { api, ApiError } from "@/lib/api";
import type { PaymentResult } from "@/lib/payments";

/**
 * A payment the customer has made that the server has not confirmed yet.
 *
 * The receipt used to be sent once. If the connection dropped in that moment
 * the order was withdrawn and the customer told nothing had been ordered,
 * although the money had been taken. It is now kept on the phone until the
 * server gives an answer, and sent again when the app is next opened.
 */
const KEY = "reditoe.pendingPayment";

export type Receipt = PaymentResult & { orderId: string };

export const keepReceipt = (receipt: Receipt) =>
  AsyncStorage.setItem(KEY, JSON.stringify(receipt)).catch(() => {});

export const dropReceipt = () => AsyncStorage.removeItem(KEY).catch(() => {});

/** The server looked at the receipt and refused it; anything else is no answer. */
export const wasRefused = (error: unknown) =>
  error instanceof ApiError && [400, 403, 404].includes(error.status) && !error.transient;

/** Sends a kept receipt again. True when that placed the order. */
export async function resendReceipt(): Promise<boolean> {
  const raw = await AsyncStorage.getItem(KEY).catch(() => null);
  if (!raw) return false;
  try {
    await api.verifyPayment(JSON.parse(raw) as Receipt);
    await dropReceipt();
    return true;
  } catch (error) {
    if (wasRefused(error)) await dropReceipt();
    return false;
  }
}
