import { useCallback } from "react";
import { useRouter } from "expo-router";
import { Alert } from "@/lib/alert";
import type { Dish } from "@/lib/data";
import { useStore } from "@/lib/store";

/**
 * What every "Add" button does before anything goes in the cart.
 *
 * A closed kitchen says so here rather than on the payment screen, where the
 * server refuses the order. And a cart holds one restaurant's food at a time:
 * one tap on another restaurant's dish used to empty it without a word.
 */
export function useCanAdd() {
  const { cartRestaurantId, restaurantById } = useStore();

  return useCallback(
    (restaurantId: string, add: () => void) => {
      const restaurant = restaurantById(restaurantId);
      if (restaurant?.isOpen === false) {
        Alert.alert(
          "Closed right now",
          `${restaurant.name} is not taking orders at the moment. Please try again later.`
        );
        return;
      }
      if (cartRestaurantId === null || cartRestaurantId === restaurantId) {
        add();
        return;
      }
      const current = restaurantById(cartRestaurantId)?.name ?? "another restaurant";
      Alert.alert(
        "Start a new cart?",
        `Your cart has food from ${current}. Adding this will empty it, because an order can only come from one restaurant.`,
        [
          { text: "Keep my cart", style: "cancel" },
          { text: "Start new cart", onPress: add },
        ]
      );
    },
    [cartRestaurantId, restaurantById]
  );
}

/** The "+" on a dish: straight into the cart, or to its page when there is a choice to make. */
export function useAddDish() {
  const router = useRouter();
  const { addLine } = useStore();
  const canAdd = useCanAdd();

  return useCallback(
    (dish: Dish) => {
      if (dish.portions?.length || dish.extras?.length) router.push(`/dish/${dish.id}`);
      else canAdd(dish.restaurantId, () => addLine(dish));
    },
    [addLine, canAdd, router]
  );
}
