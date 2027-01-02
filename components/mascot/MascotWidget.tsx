"use client";

import { useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { useCartStore } from "@/store/cart";
import { useEntryStore } from "@/store/entry";
import TalkToMascotButton from "./TalkToMascotButton";

const subscribeNoop = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

export default function MascotWidget() {
  const pathname = usePathname();
  const mounted = useSyncExternalStore(
    subscribeNoop,
    getClientSnapshot,
    getServerSnapshot
  );

  const cartCount = useCartStore((s) => s.getCartCount());
  const homeMode = useEntryStore((s) => s.homeMode);

  if (!mounted) return null;

  // Hide the floating CTA on `/` when the Bunny AI Host is already shown in the Hero.
  if (pathname === "/" && homeMode === "mascot") return null;

  const hideFloatingButton =
    pathname === "/checkout" || pathname?.startsWith("/order-confirmed");

  return (
    <TalkToMascotButton
      href="/voice-order"
      hasCartItems={cartCount > 0}
      hidden={hideFloatingButton}
    />
  );
}
