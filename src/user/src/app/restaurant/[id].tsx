import React from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  Card,
  Divider,
  EmptyState,
  Rating,
  SectionHead,
  TabStrip,
  Txt,
  colors,
} from "@/components/ui";
import { DishImage, MenuDishCard, MenuDishRow } from "@/components/cards";
import { Photo } from "@/components/photo";
import { photoUri } from "@/lib/images";
import { CartBar } from "@/components/cart-bar";
import { ScreenHeader, HeaderIcon } from "@/components/screen-header";
import { compactCount, currency } from "@/lib/format";
import { useStore } from "@/lib/store";
import { openStatus } from "@/lib/hours";
import { useCanAdd } from "@/lib/add-dish";
import { APP_LINK, shareText } from "@/lib/share";

/**
 * The restaurant screen, laid out as the reference draws it: identity block,
 * coupon strip, the three delivery facts, a menu tab strip, the "Recommended
 * for you" rail, the combo card, then the bestseller list.
 */

/**
 * The delivery facts: the estimated delivery time, and the packing charge the
 * admin set for this restaurant - shown as set, ₹0 included, because that is
 * what the bill will carry. (The "free delivery above ₹200" line is gone: no
 * such rule exists in the bill.)
 */
function DeliveryFacts({ eta, packaging }: { eta: string; packaging: number }) {
  const facts = [
    { icon: "bicycle-outline" as const, title: "Estimated delivery", detail: eta },
    {
      icon: "cube-outline" as const,
      title: "Packing charges",
      detail: packaging > 0 ? currency(packaging) : "₹0",
    },
  ];

  return (
    <Card className="mx-4 mt-3 flex-row px-1 py-3">
      {facts.map((fact, index) => (
        <View
          key={fact.title}
          className={`flex-1 flex-row items-center gap-1.5 px-1.5 ${
            index > 0 ? "border-l border-line" : ""
          }`}
        >
          <Ionicons name={fact.icon} size={18} color={colors.ink.soft} />
          <View className="min-w-0 flex-1">
            {/* Left to wrap, so a long title never ellipsises at phone width. */}
            <Txt size="micro" weight="bold" numberOfLines={2}>
              {fact.title}
            </Txt>
            <Txt size="micro" tone="muted" numberOfLines={2}>
              {fact.detail}
            </Txt>
          </View>
        </View>
      ))}
    </Card>
  );
}

/** "Make it a perfect meal!" — the amber combo card. */
function ComboCard({
  name,
  contents,
  price,
  originalPrice,
  dishIds,
  onAdd,
}: {
  name: string;
  contents: string;
  price: number;
  originalPrice: number;
  dishIds: string[];
  onAdd: () => void;
}) {
  const { dishById } = useStore();
  const percent = Math.round(((originalPrice - price) / originalPrice) * 100);
  const parts = dishIds.map((id) => dishById(id)).filter(Boolean);

  return (
    <View className="mx-4 mt-6 rounded-card bg-sun-50 p-3">
      <Txt size="sm" weight="semibold" tone="soft">
        Make it a perfect meal!
      </Txt>
      <Txt size="lg" weight="bold" className="mt-0.5">
        {name}
      </Txt>
      <Txt size="tiny" tone="muted" numberOfLines={2} className="mt-0.5">
        {contents}
      </Txt>

      {/* The reference sets the plates and the button beside the copy; at phone
          width that squeezes the title to one word per line, so they sit under
          it instead. */}
      <View className="mt-3 flex-row items-center gap-3">
        <View className="flex-row items-center gap-1">
          {parts.map((part, index) => (
            <React.Fragment key={part!.id}>
              {index > 0 && (
                <Txt size="tiny" tone="muted">
                  +
                </Txt>
              )}
              <DishImage dish={part!} size={40} height={40} radius={8} index={index} />
            </React.Fragment>
          ))}
        </View>

        <View className="min-w-0 flex-1 flex-row items-baseline gap-1.5">
          <Txt weight="bold">{currency(price)}</Txt>
          <Txt size="tiny" tone="faint" className="line-through">
            {currency(originalPrice)}
          </Txt>
          <Txt size="tiny" weight="bold" tone="ok">
            {percent}% OFF
          </Txt>
        </View>

        <Pressable
          onPress={onAdd}
          className="h-10 items-center justify-center rounded-tile border border-brand-500 bg-surface px-5 active:opacity-70"
        >
          <Txt size="sm" weight="bold" tone="brand">
            ADD
          </Txt>
        </Pressable>
      </View>
    </View>
  );
}

export default function RestaurantScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { addLine, combosForRestaurant, dishById, dishesForRestaurant, favourites, restaurantById, restaurantOffers, refreshOffers, toggleFavourite } = useStore();
  const canAdd = useCanAdd();
  useFocusEffect(refreshOffers);
  const [allOffers, setAllOffers] = React.useState(false);
  const restaurant = restaurantById(id);
  const status = openStatus(restaurant ?? {});

  const menu = restaurant ? dishesForRestaurant(restaurant.id) : [];
  const sections = React.useMemo(() => {
    const bestsellers = menu.filter((d) => d.tag === "Bestseller");
    const byCategory = [...new Set(menu.map((d) => d.category))];
    return ["Recommended", ...(bestsellers.length ? ["Bestsellers"] : []), ...byCategory];
  }, [menu]);

  const [tab, setTab] = React.useState("Recommended");

  if (!restaurant) {
    return (
      <SafeAreaView edges={["top"]} className="flex-1 bg-surface">
        <ScreenHeader title="Restaurant" />
        <EmptyState
          icon="storefront-outline"
          title="Restaurant not found"
          detail="It may have closed, or the link is out of date."
          action="Back to home"
          onAction={() => router.replace("/")}
        />
      </SafeAreaView>
    );
  }

  const isFavourite = favourites.includes(restaurant.id);
  const pageOffers = restaurantOffers(restaurant.id);
  const ownOffers = pageOffers.filter((offer) => (offer.restaurantIds ?? []).length > 0);
  const shownOffers = allOffers ? pageOffers : pageOffers.slice(0, 3);
  const combos = combosForRestaurant(restaurant.id);
  const recommended = menu.slice(0, 6);
  const bestsellers = menu.filter((d) => d.tag === "Bestseller");

  const listed =
    tab === "Recommended"
      ? menu
      : tab === "Bestsellers"
        ? bestsellers
        : menu.filter((d) => d.category === tab);

  const addCombo = (dishIds: string[]) =>
    canAdd(restaurant.id, () => {
      dishIds.forEach((dishId) => {
        const dish = dishById(dishId);
        if (dish) addLine(dish);
      });
      router.push("/cart");
    });

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-surface">
      <ScreenHeader
        title={restaurant.name}
        border
        right={
          <>
            <HeaderIcon
              icon={isFavourite ? "heart" : "heart-outline"}
              color={isFavourite ? colors.brand[600] : colors.ink.default}
              onPress={() => toggleFavourite(restaurant.id)}
              label={isFavourite ? "Remove from favourites" : "Add to favourites"}
            />
            <HeaderIcon
              icon="share-social-outline"
              label="Share"
              onPress={() =>
                void shareText(
                  `Order from ${restaurant.name} on Reditoe: ${APP_LINK}/restaurant/${restaurant.id}`
                )
              }
            />
          </>
        }
      />

      <ScrollView showsVerticalScrollIndicator={false} contentContainerClassName="pb-32">
        {/* Identity block */}
        <View className="flex-row gap-3 px-4 pt-4">
          <Photo uri={photoUri(restaurant, 300)} width={84} height={84} radius={12} />

          <View className="min-w-0 flex-1">
            {restaurant.offer && ownOffers.length > 0 && (
              <View className="mb-1.5 self-start rounded-md bg-leaf-50 px-2 py-1">
                <Txt size="tiny" weight="bold" className="text-leaf-700">
                  {restaurant.offer}
                </Txt>
              </View>
            )}

            <Txt size="2xl" weight="bold" numberOfLines={1}>
              {restaurant.name}
            </Txt>
            <Txt size="sm" tone="muted" numberOfLines={1} className="mt-0.5">
              {restaurant.cuisines.join(", ")}
            </Txt>

            <View className="mt-1.5 flex-row items-center gap-1.5">
              <Rating
                value={restaurant.rating}
                count={`${compactCount(restaurant.ratingCount)}`}
              />
              <Txt size="tiny" tone="muted">
                · {restaurant.etaMinutes[0]}-{restaurant.etaMinutes[1]} mins
                {restaurant.priceForTwo > 0 ? ` · ${currency(restaurant.priceForTwo)} for two` : ""}
              </Txt>
            </View>

            {/* From the vendor's working hours, read on Indian time. This was a
                fixed "Open now · Closes at 11:00 PM" at every hour. */}
            <View className="mt-1 flex-row items-center gap-1">
              <Txt size="sm" weight="semibold" tone={status.open ? "ok" : "bad"}>
                {status.label}
              </Txt>
              {status.detail ? (
                <Txt size="sm" tone="muted">
                  · {status.detail}
                </Txt>
              ) : null}
            </View>
          </View>
        </View>

        {/* Every active offer that works here: this restaurant's own first,
            then ones for all restaurants. Nothing when there are none. */}
        {pageOffers.length > 0 && (
          <View className="mx-4 mt-3 gap-2">
            {shownOffers.map((offer) => (
              <View
                key={offer.id}
                className="flex-row items-center gap-2 rounded-card border border-sun-100 bg-sun-50 px-3 py-2.5"
              >
                <Ionicons name="pricetag-outline" size={18} color={colors.sun[600]} />
                <Txt size="tiny" tone="soft" className="min-w-0 flex-1">
                  Use code <Txt size="tiny" weight="bold">{offer.code}</Txt> & get{" "}
                  {offer.lead ? `${offer.lead.toLowerCase()} ` : ""}
                  {offer.figure} {offer.trail.toLowerCase()}
                  {offer.kind === "percent" && offer.maxDiscount
                    ? ` up to ${currency(offer.maxDiscount)}`
                    : ""}
                  {offer.minOrder > 0 ? ` on orders of ${currency(offer.minOrder)} or more` : ""}
                </Txt>
              </View>
            ))}
            {pageOffers.length > 3 && (
              <Pressable
                onPress={() => setAllOffers((open) => !open)}
                hitSlop={8}
                className="self-start py-1 active:opacity-70"
              >
                <Txt size="sm" weight="bold" tone="brand">
                  {allOffers ? "Show fewer offers" : `View all ${pageOffers.length} offers`}
                </Txt>
              </Pressable>
            )}
          </View>
        )}

        <DeliveryFacts
          eta={`${restaurant.etaMinutes[0]}-${restaurant.etaMinutes[1]} mins`}
          packaging={restaurant.packagingFee}
        />

        <TabStrip
          tabs={sections}
          value={tab}
          onChange={setTab}
          className="mt-4"
        />

        {tab === "Recommended" && menu.length > 0 ? (
          <>
            <View className="mt-5">
              <SectionHead title="Recommended for you" className="mb-3 px-4" />
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerClassName="gap-3 px-4"
              >
                {recommended.map((dish, index) => (
                  <MenuDishCard key={dish.id} dish={dish} index={index} />
                ))}
              </ScrollView>
            </View>

            {combos.map((combo) => (
              <ComboCard
                key={combo.id}
                name={combo.name}
                contents={combo.contents}
                price={combo.price}
                originalPrice={combo.originalPrice}
                dishIds={combo.dishIds}
                onAdd={() => addCombo(combo.dishIds)}
              />
            ))}

            {bestsellers.length > 0 && (
              <View className="mt-6">
                <SectionHead
                  title="Bestsellers"
                  action="See more"
                  onAction={() => setTab("Bestsellers")}
                  className="mb-1 px-4"
                />
                {bestsellers.map((dish, index) => (
                  <React.Fragment key={dish.id}>
                    {index > 0 && <Divider className="mx-4" />}
                    <MenuDishRow dish={dish} index={index} />
                  </React.Fragment>
                ))}
              </View>
            )}

            {/* The whole menu under its own headings. This tab stopped at six
                dishes, and the rest were only behind the tabs above. */}
            {[...new Set(menu.map((dish) => dish.category))].map((category) => (
              <View key={category} className="mt-6">
                <SectionHead title={category} className="mb-1 px-4" />
                {menu
                  .filter((dish) => dish.category === category)
                  .map((dish, index) => (
                    <React.Fragment key={dish.id}>
                      {index > 0 && <Divider className="mx-4" />}
                      <MenuDishRow dish={dish} index={index} />
                    </React.Fragment>
                  ))}
              </View>
            ))}
          </>
        ) : listed.length === 0 ? (
          <EmptyState
            icon="restaurant-outline"
            title="Nothing here yet"
            detail={
              menu.length === 0
                ? "This restaurant has no dishes to order right now."
                : "No dishes in this section."
            }
            action={menu.length === 0 ? "See other restaurants" : "See recommended"}
            onAction={() => (menu.length === 0 ? router.replace("/") : setTab("Recommended"))}
          />
        ) : (
          <View className="mt-2">
            {listed.map((dish, index) => (
              <React.Fragment key={dish.id}>
                {index > 0 && <Divider className="mx-4" />}
                <MenuDishRow dish={dish} index={index} />
              </React.Fragment>
            ))}
          </View>
        )}
      </ScrollView>

      <CartBar offset={16} />
    </SafeAreaView>
  );
}
