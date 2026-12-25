"use client";

import * as React from "react";
import { Plus, Trash2, UploadCloud, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useCreateMenuItem, useUpdateMenuItem, useUploadMenuImage } from "@/lib/queries";
import type { MenuItem } from "@/lib/types";

/**
 * The form for one dish: what it is, its price, whether it can be ordered now
 * and its photo. Every field here is saved and shown in the customer app.
 */

const NAME_LIMIT = 100;
const DESCRIPTION_LIMIT = 300;

type FoodType = "veg" | "non-veg" | "egg";
const FOOD_TYPES: { value: FoodType; label: string; className: string }[] = [
  { value: "veg", label: "Veg", className: "border-emerald-600 text-emerald-600" },
  { value: "non-veg", label: "Non-veg", className: "border-rose-600 text-rose-600" },
  { value: "egg", label: "Egg", className: "border-amber-500 text-amber-500" },
];

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="text-[0.8125rem] font-semibold text-primary">{children}</h3>
  );
}

function Required() {
  return <span className="text-primary"> *</span>;
}

/**
 * Add a menu item, or change one.
 *
 * Pass `item` to edit it: the sheet fills from that item and saves over it
 * instead of creating another. The rows had an edit button that did nothing,
 * so a price or a description could be typed once when the item was created
 * and never corrected.
 *
 * `trigger` replaces the default "Add Menu Item" button, so a row can open the
 * same sheet from its own pencil.
 */
export function AddMenuItemSheet({
  restaurantId,
  categories,
  cuisines,
  item,
  trigger,
}: {
  restaurantId: string;
  /** Offered as the category list; the menu's own categories. */
  categories: string[];
  cuisines: string[];
  item?: MenuItem;
  trigger?: React.ReactNode;
}) {
  const create = useCreateMenuItem();
  const update = useUpdateMenuItem();
  const editing = Boolean(item);
  const [open, setOpen] = React.useState(false);

  const [name, setName] = React.useState("");
  const [category, setCategory] = React.useState("");
  const [cuisine, setCuisine] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [foodType, setFoodType] = React.useState<FoodType>("veg");
  const [tags, setTags] = React.useState<string[]>([]);
  const [tagDraft, setTagDraft] = React.useState("");
  const [price, setPrice] = React.useState("");
  const [image, setImage] = React.useState("");
  const upload = useUploadMenuImage();
  const fileRef = React.useRef<HTMLInputElement>(null);
  const [availability, setAvailability] = React.useState("available");

  const sellingPrice = Number(price) || 0;
  const complete = name.trim() !== "" && category !== "" && sellingPrice > 0;

  function reset() {
    setName("");
    setCategory("");
    setCuisine("");
    setDescription("");
    setFoodType("veg");
    setTags([]);
    setTagDraft("");
    setPrice("");
    setImage("");
    setAvailability("available");
  }

  function addTag() {
    const value = tagDraft.trim();
    if (!value || tags.includes(value)) return;
    setTags([...tags, value]);
    setTagDraft("");
  }

  async function pickImage(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      setImage(await upload.mutateAsync(file));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't upload that photo");
    }
  }

  /*
   * Fill from the item being edited each time the sheet opens, so a change
   * that was abandoned is not still sitting in the form the next time.
   */
  React.useEffect(() => {
    if (!open || !item) return;
    setName(item.name ?? "");
    setCategory(item.category ?? "");
    setCuisine(item.cuisine ?? "");
    setDescription(item.description ?? "");
    setFoodType(item.foodType ?? (item.isVeg === false ? "non-veg" : "veg"));
    setTags(item.tags ?? []);
    setTagDraft("");
    setImage(item.image ?? "");
    setPrice(item.price != null ? String(item.price) : "");
    setAvailability(item.isAvailable === false ? "unavailable" : "available");
  }, [open, item]);

  async function save() {
    const draft = {
      restaurantId,
      name: name.trim(),
      category,
      cuisine,
      description: description.trim(),
      foodType,
      // A tag typed but not yet added with Enter still counts.
      tags: [...new Set([...tags, tagDraft.trim()].filter(Boolean))],
      image,
      price: sellingPrice,
      isAvailable: availability === "available",
    };

    try {
      if (item?._id) {
        await update.mutateAsync({ id: item._id, ...draft });
        toast.success(`${name.trim()} updated`);
      } else {
        await create.mutateAsync(draft);
        toast.success(`${name.trim()} added to the menu`);
        reset();
      }
      setOpen(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't save the item");
    }
  }

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        {trigger ?? (
          <Button size="lg">
            <Plus className="size-4" />
            Add Menu Item
          </Button>
        )}
      </SheetTrigger>
      <SheetContent className="w-full sm:max-w-md">
        <SheetHeader>
          <SheetTitle>{editing ? "Edit Menu Item" : "Add New Menu Item"}</SheetTitle>
        </SheetHeader>

        <div className="flex-1 space-y-5 overflow-y-auto px-4 pb-4">
          <section className="space-y-3">
            <SectionTitle>Basic Information</SectionTitle>

            <div className="space-y-1.5">
              <Label htmlFor="item-name">
                Item Name
                <Required />
              </Label>
              <Input
                id="item-name"
                value={name}
                maxLength={NAME_LIMIT}
                placeholder="Enter item name"
                onChange={(event) => setName(event.target.value)}
              />
              <p className="text-right text-[0.6875rem] text-muted-foreground">
                {name.length}/{NAME_LIMIT}
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="item-category">
                  Category
                  <Required />
                </Label>
                <Select value={category} onValueChange={setCategory}>
                  <SelectTrigger id="item-category" className="w-full">
                    <SelectValue placeholder="Select Category" />
                  </SelectTrigger>
                  <SelectContent>
                    {categories.map((option) => (
                      <SelectItem key={option} value={option}>
                        {option}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="item-cuisine">
                  Cuisine
                </Label>
                <Select value={cuisine} onValueChange={setCuisine}>
                  <SelectTrigger id="item-cuisine" className="w-full">
                    <SelectValue placeholder="Select Cuisine" />
                  </SelectTrigger>
                  <SelectContent>
                    {cuisines.map((option) => (
                      <SelectItem key={option} value={option}>
                        {option}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="item-description">
                Description
              </Label>
              <Textarea
                id="item-description"
                rows={3}
                value={description}
                maxLength={DESCRIPTION_LIMIT}
                placeholder="Enter item description"
                onChange={(event) => setDescription(event.target.value)}
              />
              <p className="text-right text-[0.6875rem] text-muted-foreground">
                {description.length}/{DESCRIPTION_LIMIT}
              </p>
            </div>

            <div className="space-y-1.5">
              <Label>Item Type</Label>
              <RadioGroup
                value={foodType}
                onValueChange={(value) => setFoodType(value as FoodType)}
                className="flex flex-wrap gap-5"
              >
                {FOOD_TYPES.map((option) => (
                  <div key={option.value} className="flex items-center gap-2">
                    <RadioGroupItem
                      value={option.value}
                      id={`item-${option.value}`}
                      className={option.className}
                    />
                    <Label htmlFor={`item-${option.value}`} className="font-normal">
                      {option.label}
                    </Label>
                  </div>
                ))}
              </RadioGroup>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="item-tags">Tags (Optional)</Label>
              <Input
                id="item-tags"
                value={tagDraft}
                placeholder="Add tags and press enter"
                onChange={(event) => setTagDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    addTag();
                  }
                }}
              />
              {tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {tags.map((tag) => (
                    <span
                      key={tag}
                      className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[0.6875rem] font-medium"
                    >
                      {tag}
                      <button
                        type="button"
                        aria-label={`Remove ${tag}`}
                        onClick={() => setTags(tags.filter((entry) => entry !== tag))}
                        className="text-muted-foreground hover:text-foreground"
                      >
                        <X className="size-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </section>

          <section className="space-y-3">
            <SectionTitle>Pricing</SectionTitle>
            <div className="space-y-1.5">
              <Label htmlFor="item-price">
                Price (₹)
                <Required />
              </Label>
              <Input
                id="item-price"
                type="number"
                min={0}
                value={price}
                placeholder="e.g. 199"
                onChange={(event) => setPrice(event.target.value)}
              />
            </div>
          </section>

          <section className="space-y-3">
            <SectionTitle>Availability</SectionTitle>
            <div>
              <div className="space-y-1.5">
                <RadioGroup
                  value={availability}
                  onValueChange={setAvailability}
                  className="flex flex-wrap gap-4"
                >
                  <div className="flex items-center gap-2">
                    <RadioGroupItem value="available" id="item-available" />
                    <Label htmlFor="item-available" className="font-normal">
                      Available
                    </Label>
                  </div>
                  <div className="flex items-center gap-2">
                    <RadioGroupItem value="unavailable" id="item-unavailable" />
                    <Label htmlFor="item-unavailable" className="font-normal">
                      Unavailable
                    </Label>
                  </div>
                </RadioGroup>
              </div>
            </div>
          </section>

          <section className="space-y-2">
            <SectionTitle>Item Image</SectionTitle>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              aria-label="Dish photo"
              onChange={pickImage}
            />
            {image ? (
              <div className="flex items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={image}
                  alt="Dish"
                  className="size-20 rounded-xl border border-border object-cover"
                />
                <Button
                  variant="outline"
                  size="sm"
                  disabled={upload.isPending}
                  onClick={() => fileRef.current?.click()}
                >
                  {upload.isPending ? "Uploading…" : "Change photo"}
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Remove photo"
                  onClick={() => setImage("")}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            ) : (
              <button
                type="button"
                disabled={upload.isPending}
                onClick={() => fileRef.current?.click()}
                className="flex w-full flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-border px-4 py-6 text-center transition-colors hover:bg-muted/60"
              >
                <UploadCloud className="size-5 text-muted-foreground" />
                <span className="text-[0.8125rem] font-medium">
                  {upload.isPending ? "Uploading…" : "Upload a photo"}
                </span>
                <span className="text-[0.6875rem] text-muted-foreground">JPG, PNG or WebP</span>
              </button>
            )}
          </section>
        </div>

        <SheetFooter className="flex-row justify-end">
          <Button
            variant="outline"
            onClick={() => {
              reset();
              setOpen(false);
            }}
          >
            Cancel
          </Button>
          <Button
            disabled={!complete || create.isPending || update.isPending || upload.isPending}
            onClick={save}
          >
            {create.isPending || update.isPending ? "Saving…" : "Save Item"}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
