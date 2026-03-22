import { authenticate } from "../shopify.server";
import db from "../db.server";
import { sendLowStockAlert } from "../utils/notifications.server";
import { GET_VARIANT_BY_INVENTORY_ITEM } from "../utils/inventory.server";

/**
 * Webhook handler for INVENTORY_LEVELS_UPDATE.
 *
 * Shopify sends a POST to /webhooks whenever inventory changes.
 * authenticate.webhook() verifies the HMAC signature automatically.
 *
 * Payload fields used:
 *   - inventory_item_id: Shopify InventoryItem numeric ID
 *   - available: Updated available quantity (can be null = unavailable)
 *   - location_id: Location where the change occurred (informational)
 */
export const action = async ({ request }) => {
  let topic, shop, payload, admin;

  try {
    ({ topic, shop, payload, admin } = await authenticate.webhook(request));
  } catch (err) {
    // HMAC verification failed or malformed request
    console.error("[webhook] Authentication failed:", err.message);
    return new Response("Unauthorized", { status: 401 });
  }

  // Only handle inventory updates; acknowledge other topics with 200
  if (topic !== "INVENTORY_LEVELS_UPDATE") {
    return new Response("Topic not handled", { status: 200 });
  }

  const { inventory_item_id, available } = payload;

  // Treat null available as 0 (out of stock / tracking disabled)
  const quantity = available ?? 0;

  // Build the Shopify GID for the inventory item
  const inventoryItemGid = `gid://shopify/InventoryItem/${inventory_item_id}`;

  // Look up which variant (and product) this inventory item belongs to
  let variant = null;
  try {
    if (!admin) {
      console.warn("[webhook] No admin context — cannot query variant for shop:", shop);
      return new Response("OK", { status: 200 });
    }

    const response = await admin.graphql(GET_VARIANT_BY_INVENTORY_ITEM, {
      variables: { id: inventoryItemGid },
    });

    const { data } = await response.json();
    variant = data?.inventoryItem?.variant ?? null;
  } catch (err) {
    console.error("[webhook] GraphQL lookup failed:", err.message);
    return new Response("OK", { status: 200 });
  }

  if (!variant || !variant.product) {
    // Could not resolve the variant — skip silently
    return new Response("OK", { status: 200 });
  }

  const { sku, displayName, product } = variant;

  // Load alert settings for this shop
  const settings = await db.alertSettings.findUnique({ where: { shop } });

  if (!settings) {
    // App not configured for this shop yet
    return new Response("OK", { status: 200 });
  }

  if (!settings.emailEnabled || !settings.alertEmail) {
    // Emails are disabled or no address configured
    return new Response("OK", { status: 200 });
  }

  // Resolve threshold: per-product override takes precedence
  const override = await db.productOverride.findUnique({
    where: { shop_productId: { shop, productId: product.id } },
  });
  const threshold = override?.threshold ?? settings.globalThreshold;

  // Only alert if the new quantity is at or below the threshold
  if (quantity > threshold) {
    return new Response("OK", { status: 200 });
  }

  // Send email and log the notification
  try {
    await sendLowStockAlert(settings.alertEmail, {
      title: product.title,
      sku: sku || "",
      quantity,
      threshold,
      productId: product.id,
      shop,
    });

    await db.notificationLog.create({
      data: {
        shop,
        productId: product.id,
        productTitle: product.title,
        sku: sku || "",
        quantity,
        threshold,
      },
    });

    console.info(
      `[webhook] Alert sent for ${product.title} (qty ${quantity} ≤ threshold ${threshold}) → ${settings.alertEmail}`,
    );
  } catch (err) {
    // Log but don't fail — Shopify retries on non-2xx only
    console.error("[webhook] Failed to send alert or write log:", err.message);
  }

  return new Response("OK", { status: 200 });
};
