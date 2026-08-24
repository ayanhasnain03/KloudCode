import { Polar } from "@polar-sh/sdk";

type PolarServer = "sandbox" | "production";

function getRequiredEnv(name: string): string {
  const value = process.env[name];

  if (!value) {
    throw new Error(`Environment variable ${name} is not set`);
  }

  return value;
}

export function getPolarAccessToken(): string {
  return getRequiredEnv("POLAR_ACCESS_TOKEN");
}

export function getPolarProductId(): string {
  return getRequiredEnv("POLAR_PRODUCT_ID");
}

export function getPolarCreditsMeterId(): string {
  return getRequiredEnv("POLAR_CREDITS_METER_ID");
}

export function getPolarServer(): PolarServer {
  const server = process.env.POLAR_SERVER;

  if (!server) {
    return "sandbox";
  }

  if (server !== "sandbox" && server !== "production") {
    throw new Error(`Invalid Polar server: ${server}`);
  }

  return server;
}

const polar = new Polar({
  accessToken: getPolarAccessToken(),
  server: getPolarServer(),
});

function hasStatusCode(
  error: unknown,
): error is { statusCode: number } {
  return (
    typeof error === "object" &&
    error !== null &&
    "statusCode" in error &&
    typeof error.statusCode === "number"
  );
}

type CreateCheckoutUrlParams = {
  customerExternalId: string;
  requestUrl: string;
};

/**
 * Creates a Polar checkout URL for a customer.
 */
export async function createCheckoutUrl({
  customerExternalId,
  requestUrl,
}: CreateCheckoutUrlParams): Promise<string> {
  const result = await polar.checkouts.create({
    products: [getPolarProductId()],
    successUrl: new URL(
      "/billing/success",
      requestUrl,
    ).toString(),
    externalCustomerId: customerExternalId,
    metadata: {
      source: "kloud-code",
    },
  });

  return result.url;
}

/**
 * Creates a Polar customer portal URL.
 */
export async function createCustomerPortalUrl({
  customerExternalId,
  requestUrl,
}: CreateCheckoutUrlParams): Promise<string> {
  const result = await polar.customerSessions.create({
    externalCustomerId: customerExternalId,
    returnUrl: new URL(
      "/billing/success",
      requestUrl,
    ).toString(),
  });

  return result.customerPortalUrl;
}

/**
 * Returns the customer's current available credit balance.
 */
export async function getAvailableCreditsBalance(
  customerExternalId: string,
): Promise<number> {
  try {
    const customerState =
      await polar.customers.getStateExternal({
        externalId: customerExternalId,
      });

    const creditsMeterId = getPolarCreditsMeterId();
    const creditsMeter = customerState.activeMeters.find(
      (meter) => meter.meterId === creditsMeterId,
    );

    if (!creditsMeter) {
      return 0;
    }

    return creditsMeter.balance;
  } catch (error) {
    if (
      hasStatusCode(error) &&
      error.statusCode === 404
    ) {
      return 0;
    }

    throw error;
  }
}

type IngestAiUsageParams = {
  externalCustomerId: string;
  eventId: string;
  credits: number;
};

/**
 * Sends AI usage to Polar.
 */
export async function ingestAiUsage({
  externalCustomerId,
  eventId,
  credits,
}: IngestAiUsageParams): Promise<void> {
  if (!Number.isFinite(credits) || credits <= 0) {
    return;
  }

  await polar.events.ingest({
    events: [
      {
        name: "kloudcode_usage",
        externalId: eventId,
        externalCustomerId,
        metadata: {
          credits,
        },
      },
    ],
  });
}
