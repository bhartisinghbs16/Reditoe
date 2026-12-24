import { useRouter } from "expo-router";
import { Alert } from "@/lib/alert";
import { useCanAdd } from "@/lib/add-dish";
import { useStore, type PlacedOrder } from "@/lib/store";

/**
 * "Reorder", from the list and from the order itself.
 *
 * It used to open the cart whatever happened: empty when the dishes had left
 * the menu, and at the plain price of a dish ordered in a larger size.
 */
export function useReorder() {
  const router = useRouter();
  const { reorder } = useStore();
  const canAdd = useCanAdd();

  return (order: PlacedOrder) =>
    canAdd(order.restaurantId, () => {
      const { problem, missing } = reorder(order);
      if (problem) {
        Alert.alert("Can't reorder", problem);
        return;
      }
      router.push("/cart");
      if (missing.length > 0) {
        Alert.alert(
          "Some dishes were left out",
          `No longer on the menu: ${missing.join(", ")}. The rest is in your cart.`
        );
      }
    });
}
