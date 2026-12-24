/**
 * The answers on the Help & Support screen.
 *
 * Every answer describes what the app and the server actually do; when a rule
 * changes there, change it here too. Amounts that the admin sets per
 * restaurant or per account (packing charges, delivery fees, cash on
 * delivery) are described, never quoted.
 */

export interface HelpQuestion {
  q: string;
  a: string;
}

export interface HelpSection {
  id: string;
  title: string;
  icon:
    | "bag-handle-outline"
    | "card-outline"
    | "return-down-back-outline"
    | "wallet-outline"
    | "pricetags-outline"
    | "bicycle-outline"
    | "person-circle-outline";
  questions: HelpQuestion[];
}

export const helpSections: HelpSection[] = [
  {
    id: "orders",
    title: "Orders",
    icon: "bag-handle-outline",
    questions: [
      {
        q: "How do I place an order?",
        a: "Choose a restaurant, add dishes to your cart, then open the cart and tap Checkout. Check the delivery address, choose how to pay and confirm. One cart holds dishes from one restaurant at a time.",
      },
      {
        q: "Can I cancel my order?",
        a: "Yes, until the restaurant accepts it. Open the order from Orders and tap Cancel. Once the restaurant has started preparing your food the order can no longer be cancelled from the app; message us from this screen and we will help.",
      },
      {
        q: "Where can I see my past orders and bills?",
        a: "All your orders are in the Orders tab. Open any order to see what you ordered, the delivery address and the full bill.",
      },
      {
        q: "Something was wrong with my order. What should I do?",
        a: "Tap New request on this screen, choose Order issue, and tell us the order ID and what went wrong. Photos help. We reply here, and you can follow the request until it is resolved.",
      },
    ],
  },
  {
    id: "payments",
    title: "Payments",
    icon: "card-outline",
    questions: [
      {
        q: "Which payment methods can I use?",
        a: "UPI, credit and debit cards, net banking and supported wallets, all through our secure payment partner, plus your Reditoe Money balance. Card details are entered on the payment partner's secure screen and are never stored in the app.",
      },
      {
        q: "Why don't I see Cash on Delivery?",
        a: "Cash on Delivery is enabled per account by Reditoe. If it is not shown at checkout, it is not available on your account yet.",
      },
      {
        q: "What makes up my bill?",
        a: "Item total, the restaurant's packing charges (if it has any), the delivery fee based on distance, a fixed platform fee of ₹10, and GST: 5% on food and 18% on the delivery and platform fees. Any tip you add is shown as its own line. Coupon discounts and Reditoe Money are taken off before you pay. The amount on the Pay button is the amount charged.",
      },
      {
        q: "My payment failed but money left my account. What now?",
        a: "If a payment does not complete, the order is not confirmed. Money taken by your bank for a payment that did not complete is normally reversed by the bank automatically. If it has not come back, send us a Payment or refund request with the order ID and the time of payment.",
      },
    ],
  },
  {
    id: "refunds",
    title: "Refunds",
    icon: "return-down-back-outline",
    questions: [
      {
        q: "How do refunds work?",
        a: "When you cancel a paid order, a refund request is raised automatically and reviewed by our team. Approved refunds go back to the way you paid; the time it takes to appear depends on your bank. You can follow every refund under Account > Payments & Refunds > Refund Status.",
      },
      {
        q: "What happens to Reditoe Money used on a cancelled order?",
        a: "It goes straight back to your wallet when the order is cancelled: credit from Reditoe returns as Reditoe credit, and money you added returns as your own balance.",
      },
      {
        q: "I was given a coupon instead of a refund. Where is it?",
        a: "Coupons issued to you appear in the cart's offers when you order, marked \"Issued to you\". Only you can see and use them.",
      },
    ],
  },
  {
    id: "wallet",
    title: "Reditoe Money (wallet)",
    icon: "wallet-outline",
    questions: [
      {
        q: "What are the two balances in my wallet?",
        a: "Added by you: money you added yourself, plus refunds paid to your wallet. It can pay up to 100% of an order. Reditoe credit: credit given to you by Reditoe, such as a goodwill credit or a referral reward. Each credit can pay up to a set share of an order, shown on the Wallet screen.",
      },
      {
        q: "How do I use Reditoe Money at checkout?",
        a: "Tick Use Reditoe Money at checkout. Reditoe credit is used first, each part up to its own share of the order, and then your own balance covers the rest. If your wallet covers the whole bill, the order is paid in full from it and there is nothing else to pay.",
      },
      {
        q: "Can I move wallet money to my bank account?",
        a: "No. Reditoe Money is spent on orders and cannot be withdrawn to a bank account. If you added money by mistake, contact support.",
      },
      {
        q: "Why is part of my balance on hold?",
        a: "Our team can hold part of a balance while a payment or refund is being checked. Held money is still yours but cannot be used until it is released. Message us if you have questions about a hold.",
      },
    ],
  },
  {
    id: "offers",
    title: "Coupons & offers",
    icon: "pricetags-outline",
    questions: [
      {
        q: "Where do I find coupons?",
        a: "Offers are shown when you have dishes in your cart: the cart and the Offers tab list the coupons that apply to that restaurant and that order, including coupons issued only to you.",
      },
      {
        q: "Why can't I apply a coupon?",
        a: "A coupon may be for a different restaurant, need a higher item total than your cart has, have expired, or have been used the maximum number of times. The cart tells you which.",
      },
      {
        q: "Is the minimum order measured before or after charges?",
        a: "On the item total, before packing, delivery, platform fees and taxes.",
      },
    ],
  },
  {
    id: "delivery",
    title: "Delivery",
    icon: "bicycle-outline",
    questions: [
      {
        q: "How long will my order take?",
        a: "Each restaurant page shows an estimated delivery time. After you order, track it live from the order screen.",
      },
      {
        q: "How is the delivery fee worked out?",
        a: "By the distance between the restaurant and your delivery address. The fee is shown in the bill before you pay.",
      },
      {
        q: "How do I change my delivery address?",
        a: "Before you pay, tap Change on the address at checkout. Save addresses you use often under Account > My Addresses. An address cannot be changed after the order is placed; message us straight away if something is wrong.",
      },
    ],
  },
  {
    id: "account",
    title: "Account",
    icon: "person-circle-outline",
    questions: [
      {
        q: "How do I sign in?",
        a: "With your mobile number and the one-time code we send to it. There is no password to remember.",
      },
      {
        q: "How do I update my name or email?",
        a: "Go to Account > Personal Information.",
      },
      {
        q: "How do I refer friends?",
        a: "Open Account > Refer & Earn to share your code. When Refer & Earn is running, the reward amounts are shown on that screen. Referral rewards are added as Reditoe credit.",
      },
      {
        q: "How do I delete my account?",
        a: "Account > Delete account. Your account is deactivated and you are signed out on every device. Your order records are kept by Reditoe as required. If you sign up again with the same number, you get a new account; nothing from the old one is carried over.",
      },
    ],
  },
];
