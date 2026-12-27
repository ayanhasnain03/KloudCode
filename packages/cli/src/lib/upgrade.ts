import open from "open"
import { apiClient } from "./api-client"

import { getErrorMessage } from "./http-errors"

export async function onUpgradeCheckout() {
  const response = await apiClient.billing.checkout.$post();
  if (!response.ok) {
    const errorMessage = await getErrorMessage(response);
    throw new Error(errorMessage);
  }
  const data = await response.json();
  await open(data.url);
  return;
}

export async function onBillingPortal() {
  const response = await apiClient.billing.portal.$post();
  if (!response.ok) {
    const errorMessage = await getErrorMessage(response);
    throw new Error(errorMessage);
  }
  const data = await response.json();
  await open(data.url);
}
