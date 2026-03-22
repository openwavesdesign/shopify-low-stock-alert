import { Resend } from "resend";

const resend = new Resend(process.env.RESEND_API_KEY);

/**
 * Sends a low-stock alert email via Resend.
 * @param {string} to - Recipient email address
 * @param {Object} product - Product details
 * @param {string} product.title - Product name
 * @param {string} product.sku - Product SKU
 * @param {number} product.quantity - Current inventory quantity
 * @param {number} product.threshold - Alert threshold
 * @param {string} product.productId - Shopify GID (gid://shopify/Product/123)
 * @param {string} product.shop - Shop domain for building the admin URL
 * @returns {Promise<Object>} Resend API response
 */
export async function sendLowStockAlert(to, product) {
  const { title, sku, quantity, threshold, productId, shop } = product;

  // Extract numeric ID from Shopify GID for admin URL
  const numericId = productId.replace("gid://shopify/Product/", "");
  const shopifyAdminUrl = shop
    ? `https://${shop}/admin/products/${numericId}`
    : `https://admin.shopify.com/products/${numericId}`;

  const statusColor = quantity === 0 ? "#D72C0D" : "#FFC453";
  const statusLabel = quantity === 0 ? "OUT OF STOCK" : "LOW STOCK";

  const htmlBody = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Low Stock Alert</title>
</head>
<body style="margin:0;padding:0;background-color:#f6f6f6;font-family:Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f6f6f6;padding:20px 0;">
    <tr>
      <td align="center">
        <table width="600" cellpadding="0" cellspacing="0" style="background-color:#ffffff;border-radius:8px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.1);">

          <!-- Header -->
          <tr>
            <td style="background-color:${statusColor};padding:24px 32px;text-align:center;">
              <p style="margin:0;font-size:13px;color:rgba(255,255,255,0.85);letter-spacing:2px;text-transform:uppercase;font-weight:600;">${statusLabel}</p>
              <h1 style="margin:8px 0 0;color:#ffffff;font-size:26px;font-weight:700;">⚠️ Low Stock Alert</h1>
            </td>
          </tr>

          <!-- Body -->
          <tr>
            <td style="padding:32px;">
              <h2 style="margin:0 0 8px;color:#202223;font-size:20px;font-weight:600;">${title}</h2>
              ${sku ? `<p style="margin:0 0 24px;color:#6d7175;font-size:14px;">SKU: ${sku}</p>` : ""}

              <!-- Stats table -->
              <table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e1e3e5;border-radius:6px;overflow:hidden;margin-bottom:24px;">
                <tr style="background-color:#f6f6f7;">
                  <td style="padding:12px 16px;font-size:13px;font-weight:600;color:#6d7175;border-bottom:1px solid #e1e3e5;">Current Stock</td>
                  <td style="padding:12px 16px;font-size:16px;font-weight:700;color:${statusColor};border-bottom:1px solid #e1e3e5;">${quantity} unit${quantity !== 1 ? "s" : ""}</td>
                </tr>
                <tr>
                  <td style="padding:12px 16px;font-size:13px;font-weight:600;color:#6d7175;">Alert Threshold</td>
                  <td style="padding:12px 16px;font-size:16px;color:#202223;">${threshold} unit${threshold !== 1 ? "s" : ""}</td>
                </tr>
              </table>

              <p style="margin:0 0 24px;color:#6d7175;font-size:14px;line-height:1.6;">
                Your inventory for <strong style="color:#202223;">${title}</strong> has dropped
                ${quantity === 0 ? "to zero" : `to ${quantity} unit${quantity !== 1 ? "s" : ""}, at or below`}
                your configured alert threshold of <strong style="color:#202223;">${threshold}</strong>.
                Please take action to restock this product.
              </p>

              <!-- CTA -->
              <table cellpadding="0" cellspacing="0" style="margin:0 auto;">
                <tr>
                  <td style="background-color:#008060;border-radius:4px;">
                    <a href="${shopifyAdminUrl}"
                       style="display:inline-block;padding:12px 28px;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none;border-radius:4px;">
                      View Product in Shopify Admin →
                    </a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="background-color:#f6f6f7;padding:16px 32px;text-align:center;border-top:1px solid #e1e3e5;">
              <p style="margin:0;font-size:12px;color:#8c9196;">
                This alert was sent by the <strong>Low Stock Alerts</strong> Shopify app.
              </p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>
  `.trim();

  const { data, error } = await resend.emails.send({
    from: "Low Stock Alerts <alerts@yourdomain.com>",
    to: [to],
    subject: `⚠️ Low Stock Alert: ${title}`,
    html: htmlBody,
  });

  if (error) {
    throw new Error(`Failed to send low-stock email: ${error.message}`);
  }

  return data;
}
