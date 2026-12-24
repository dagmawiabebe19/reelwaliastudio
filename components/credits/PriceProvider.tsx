"use client";

import { createContext, useContext, type ReactNode } from "react";
import { formatPrice, priceIn, type PriceUnit } from "@/lib/credits/price";

/** Credits unless told otherwise, so our own costs never show by mistake. */
const UnitContext = createContext<PriceUnit>("credits");

export function PriceProvider({ unit, children }: { unit: PriceUnit; children: ReactNode }) {
  return <UnitContext.Provider value={unit}>{children}</UnitContext.Provider>;
}

/** `show` prints an amount the server already put in this user's unit. `fromUsd` converts first. */
export function usePrice() {
  const unit = useContext(UnitContext);
  return {
    unit,
    show: (amount: number) => formatPrice(unit, amount),
    fromUsd: (usd: number, credits?: number) => formatPrice(unit, priceIn(unit, usd, credits)),
  };
}

/** One picture, as text for a button. */
export function PriceFromUsd({ usd }: { usd: number }) {
  return <>{usePrice().fromUsd(usd)}</>;
}
