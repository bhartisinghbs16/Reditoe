import React from "react";
import { Pressable, ScrollView, TextInput, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";
import { Chip, Divider, EmptyState, IconTile, TabStrip, Txt, colors } from "@/components/ui";
import { MenuDishRow, RestaurantRow } from "@/components/cards";
import { accents } from "@/lib/theme";
import { categories, exploreTiles } from "@/lib/data";
import { useStore } from "@/lib/store";
import { api } from "@/lib/api";

/**
 * Search. The reference set has no search mockup, so this follows the language
 * of the screens it does show — the same header type, the same underline tab
 * strip, the same result rows as the restaurant and order pages.
 */

const TABS = ["Restaurants", "Dishes"] as const;

const SORTS = [
  { id: "relevance", label: "Relevance" },
  { id: "rating", label: "Top rated" },
  { id: "eta", label: "Fastest" },
  { id: "near", label: "Nearest" },
  { id: "price", label: "Cost: low to high" },
] as const;

export default function SearchScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ category?: string; show?: string }>();
  const [query, setQuery] = React.useState("");
  const [tab, setTab] = React.useState<(typeof TABS)[number]>("Restaurants");
  const [sort, setSort] = React.useState<(typeof SORTS)[number]["id"]>("relevance");
  const [vegOnly, setVegOnly] = React.useState(false);
  const [category, setCategory] = React.useState<string | undefined>(params.category);
  const [favouritesOnly, setFavouritesOnly] = React.useState(params.show === "favourites");

  // The tab stays alive between visits, so a poster pressed later has to be
  // taken up here; only the first one ever was.
  React.useEffect(() => {
    if (params.category) setCategory(params.category);
    if (params.show === "favourites") {
      setFavouritesOnly(true);
      setTab("Restaurants");
    }
    // Taken up, so pressing the same poster or link again counts as new.
    if (params.category || params.show) router.setParams({ category: "", show: "" });
  }, [params.category, params.show, router]);

  const { addresses, selectedAddressId, dishes, itemCount, favourites, restaurantById, restaurants, destination, dataSource } = useStore();
  const [focused, setFocused] = React.useState(false);
  const [remoteRestaurants, setRemoteRestaurants] = React.useState<typeof restaurants | null>(null);
  const [notServiceable, setNotServiceable] = React.useState<{ name: string; distanceKm: number | null; message: string }[]>([]);
  // Posters send the category's name; the app's own list goes by id.
  const categoryName = category
    ? (categories.find((c) => c.id === category)?.name ?? category)
    : undefined;

  React.useEffect(() => {
    const needle = query.trim();
    if (!needle) {
      setRemoteRestaurants(null);
      setNotServiceable([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void api
        .searchRestaurants(
          needle,
          destination.latitude != null && destination.longitude != null
            ? { latitude: destination.latitude, longitude: destination.longitude }
            : undefined,
          destination.city
        )
        .then((result) => {
          if (cancelled) return;
          setRemoteRestaurants(result.restaurants);
          setNotServiceable(result.notServiceableRestaurants);
        })
        .catch(() => {
          // No answer is not "nothing found": what is on the phone is searched.
          if (!cancelled) {
            setRemoteRestaurants(null);
            setNotServiceable([]);
          }
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, destination.city, destination.latitude, destination.longitude]);

  const matchedRestaurants = React.useMemo(() => {
    const needle = query.trim().toLowerCase();
    const kind = categoryName?.trim().toLowerCase();
    const found = new Set(needle ? (remoteRestaurants ?? []).map((entry) => entry.id) : []);
    // The server's answer is a bare row; the catalogue's copy of the same
    // restaurant has its hours, distance and menu.
    const known = new Set(restaurants.map((entry) => entry.id));
    const source = [
      ...restaurants,
      ...(needle ? (remoteRestaurants ?? []) : []).filter((entry) => !known.has(entry.id)),
    ];
    let list = source.filter((restaurant) => {
      if (favouritesOnly && !favourites.includes(restaurant.id)) return false;
      const menu = dishes.filter((dish) => dish.restaurantId === restaurant.id);
      // "Veg only" keeps places with something vegetarian to order.
      if (vegOnly && !menu.some((dish) => dish.veg)) return false;
      if (
        kind &&
        !restaurant.cuisines.some((c) => c.toLowerCase().includes(kind)) &&
        !menu.some(
          (dish) => dish.category.toLowerCase() === kind || dish.name.toLowerCase().includes(kind)
        )
      )
        return false;
      if (!needle || found.has(restaurant.id)) return true;
      return (
        restaurant.name.toLowerCase().includes(needle) ||
        restaurant.cuisines.some((c) => c.toLowerCase().includes(needle)) ||
        menu.some((dish) => dish.name.toLowerCase().includes(needle))
      );
    });

    if (sort === "rating") list = [...list].sort((a, b) => b.rating - a.rating);
    if (sort === "eta") list = [...list].sort((a, b) => a.etaMinutes[0] - b.etaMinutes[0]);
    // Unknown distances and prices go last, not first as the smallest number.
    const orLast = (value: number) => (value > 0 ? value : Number.MAX_SAFE_INTEGER);
    if (sort === "near")
      list = [...list].sort((a, b) => orLast(a.distanceKm) - orLast(b.distanceKm));
    if (sort === "price")
      list = [...list].sort((a, b) => orLast(a.priceForTwo) - orLast(b.priceForTwo));
    return list;
  }, [query, vegOnly, favouritesOnly, favourites, categoryName, sort, restaurants, dishes, remoteRestaurants]);

  const matchedDishes = React.useMemo(() => {
    const needle = query.trim().toLowerCase();
    const kind = categoryName?.trim().toLowerCase();
    let list = dishes.filter((dish) => {
      if (vegOnly && !dish.veg) return false;
      if (favouritesOnly && !favourites.includes(dish.restaurantId)) return false;
      if (kind && dish.category.toLowerCase() !== kind && !dish.name.toLowerCase().includes(kind))
        return false;
      if (!needle) return true;
      return (
        dish.name.toLowerCase().includes(needle) ||
        dish.description.toLowerCase().includes(needle) ||
        dish.category.toLowerCase().includes(needle)
      );
    });
    // Dishes have no rating or time of their own: their restaurant's counts.
    const from = (dish: (typeof dishes)[number]) => restaurantById(dish.restaurantId);
    if (sort === "rating")
      list = [...list].sort((a, b) => (from(b)?.rating ?? 0) - (from(a)?.rating ?? 0));
    if (sort === "eta")
      list = [...list].sort(
        (a, b) => (from(a)?.etaMinutes[0] ?? 999) - (from(b)?.etaMinutes[0] ?? 999)
      );
    if (sort === "price") list = [...list].sort((a, b) => a.price - b.price);
    return list;
  }, [query, vegOnly, favouritesOnly, favourites, categoryName, sort, dishes, restaurantById]);

  const results =
    tab === "Restaurants" ? matchedRestaurants.length : matchedDishes.length;

  const clearAll = () => {
    setQuery("");
    setVegOnly(false);
    setFavouritesOnly(false);
    setCategory(undefined);
    setSort("relevance");
  };

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-surface">
      <View className="bg-surface px-4 pb-3 pt-2">
        <Txt size="2xl" weight="bold">
          Search
        </Txt>
        <Txt size="tiny" tone="muted">
          Find restaurants, cuisines and dishes near you
        </Txt>

        <View className="mt-3 flex-row items-center gap-2">
          <View
            className={`h-12 min-w-0 flex-1 flex-row items-center gap-2 rounded-xl border px-3 ${
              focused ? "border-brand-500" : "border-line"
            }`}
          >
            <Ionicons name="search" size={19} color={colors.ink.muted} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Search for restaurants, cuisines or dishes..."
              placeholderTextColor={colors.ink.faint}
              className="flex-1 p-0 text-[15px] text-ink"
              returnKeyType="search"
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
            />
            {query.length > 0 && (
              <Pressable onPress={() => setQuery("")} hitSlop={8} accessibilityLabel="Clear search">
                <Ionicons name="close-circle" size={18} color={colors.ink.faint} />
              </Pressable>
            )}
          </View>
        </View>
      </View>

      <TabStrip tabs={TABS} value={tab} onChange={setTab} />

      <View className="border-b border-line">
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerClassName="gap-2 px-4 py-3"
        >
          <Chip
            label="Veg only"
            icon="leaf-outline"
            active={vegOnly}
            onPress={() => setVegOnly((v) => !v)}
          />
          <Chip
            label="Favourites"
            icon="heart-outline"
            active={favouritesOnly}
            onPress={() => setFavouritesOnly((v) => !v)}
          />
          {categoryName && (
            <Chip
              label={categoryName}
              icon="close"
              active
              onPress={() => setCategory(undefined)}
            />
          )}
          {SORTS.map((option) => (
            <Chip
              key={option.id}
              label={option.label}
              active={sort === option.id}
              onPress={() => setSort(option.id)}
            />
          ))}
        </ScrollView>
      </View>

      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerClassName={itemCount > 0 ? "pb-28 pt-3" : "pb-6 pt-3"}
      >
        {/* Explore shortcuts, so an empty search isn't a dead end. */}
        {!query && !categoryName && !favouritesOnly && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerClassName="gap-3 px-4 pb-4"
          >
            {exploreTiles.map((tile) => (
              <Pressable
                key={tile.id}
                onPress={() => {
                  if (tile.id === "x1") setSort("rating");
                  if (tile.id === "x2") setVegOnly(true);
                  if (tile.id === "x3") setSort("near");
                  if (tile.id === "x4") setFavouritesOnly(true);
                }}
                style={{ width: 176 }}
                className="flex-row items-center gap-2.5 rounded-card bg-surface-sunken p-3 active:opacity-80"
              >
                <IconTile icon={tile.icon} tint={accents[tile.accent]} size={34} />
                <View className="min-w-0 flex-1">
                  <Txt size="sm" weight="bold" numberOfLines={1}>
                    {tile.title}
                  </Txt>
                  <Txt size="micro" tone="muted" numberOfLines={1}>
                    {tile.detail}
                  </Txt>
                </View>
              </Pressable>
            ))}
          </ScrollView>
        )}

        <Txt size="tiny" tone="muted" className="mb-2 px-4">
          {/* "restaurant" pluralises with -s, "dish" with -es. Sharing one
              suffix produced "restaurantes". */}
          {results}{" "}
          {tab === "Restaurants"
            ? `restaurant${results === 1 ? "" : "s"}`
            : `dish${results === 1 ? "" : "es"}`}{" "}
          found
        </Txt>

        {results === 0 && dataSource === "api" && destination.latitude == null ? (
          <EmptyState
            icon="location-outline"
            title={addresses.length > 0 ? "We can't place this address" : "Where should we deliver?"}
            detail={
              addresses.length > 0
                ? "Set its location to see the restaurants that deliver to you."
                : "Add your address to see the restaurants that deliver to you."
            }
            action={addresses.length > 0 ? "Set location" : "Add delivery address"}
            onAction={() => router.push(addresses.length > 0 ? `/address/new?id=${selectedAddressId}` : "/address/new")}
          />
        ) : results === 0 ? (
          <EmptyState
            icon="search-outline"
            title={
              dataSource !== "api"
                ? "Loading restaurants…"
                : notServiceable.length > 0
                  ? "Not serviceable"
                  : favouritesOnly && favourites.length === 0
                    ? "No favourites yet"
                    : "Nothing matched"
            }
            detail={
              notServiceable.length > 0
                ? `${notServiceable[0].name} is more than 10 km from your delivery location.`
                : favouritesOnly && favourites.length === 0
                  ? "Press the heart on a restaurant and it will be kept here."
                  : "This restaurant or dish is not available in your delivery area. Try a different search."
            }
            action="Clear filters"
            onAction={clearAll}
          />
        ) : tab === "Restaurants" ? (
          matchedRestaurants.map((restaurant, index) => (
            <RestaurantRow key={restaurant.id} restaurant={restaurant} index={index} />
          ))
        ) : (
          matchedDishes.map((dish, index) => (
            <React.Fragment key={dish.id}>
              {index > 0 && <Divider className="mx-4" />}
              <MenuDishRow
                dish={dish}
                index={index}
                showRestaurant={restaurantById(dish.restaurantId)?.name}
              />
            </React.Fragment>
          ))
        )}
      </ScrollView>

    </SafeAreaView>
  );
}
