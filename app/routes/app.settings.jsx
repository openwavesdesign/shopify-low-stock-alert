import { json } from "@remix-run/node";
import { useLoaderData, useFetcher } from "@remix-run/react";
import { useState, useEffect } from "react";
import {
  Page,
  Layout,
  Card,
  FormLayout,
  TextField,
  Checkbox,
  Button,
  Banner,
  BlockStack,
  Text,
  DataTable,
  InlineStack,
  Badge,
  Divider,
  Box,
  EmptyState,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import db from "../db.server";

// ─── Loader ──────────────────────────────────────────────────────────────────

export const loader = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;

  const [settings, logs] = await Promise.all([
    db.alertSettings.findUnique({ where: { shop } }),
    db.notificationLog.findMany({
      where: { shop },
      orderBy: { sentAt: "desc" },
      take: 10,
    }),
  ]);

  return json({
    settings: settings || {
      globalThreshold: 10,
      emailEnabled: true,
      alertEmail: null,
    },
    logs,
  });
};

// ─── Action ──────────────────────────────────────────────────────────────────

export const action = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const formData = await request.formData();
  const actionType = formData.get("_action");

  if (actionType === "saveSettings") {
    const alertEmail = formData.get("alertEmail")?.toString().trim() || null;
    const emailEnabled = formData.get("emailEnabled") === "true";
    const rawThreshold = formData.get("globalThreshold");
    const globalThreshold = parseInt(rawThreshold, 10);

    if (alertEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(alertEmail)) {
      return json({ error: "Please enter a valid email address." }, { status: 400 });
    }
    if (isNaN(globalThreshold) || globalThreshold < 0) {
      return json({ error: "Threshold must be a non-negative number." }, { status: 400 });
    }

    await db.alertSettings.upsert({
      where: { shop },
      create: { shop, alertEmail, emailEnabled, globalThreshold },
      update: { alertEmail, emailEnabled, globalThreshold },
    });

    return json({ success: true, action: "saveSettings" });
  }

  if (actionType === "clearHistory") {
    await db.notificationLog.deleteMany({ where: { shop } });
    return json({ success: true, action: "clearHistory" });
  }

  return json({ error: "Unknown action" }, { status: 400 });
};

// ─── Component ───────────────────────────────────────────────────────────────

export default function Settings() {
  const { settings, logs } = useLoaderData();
  const settingsFetcher = useFetcher();
  const clearFetcher = useFetcher();

  const [alertEmail, setAlertEmail] = useState(settings.alertEmail || "");
  const [emailEnabled, setEmailEnabled] = useState(settings.emailEnabled);
  const [globalThreshold, setGlobalThreshold] = useState(
    String(settings.globalThreshold),
  );
  const [emailError, setEmailError] = useState("");

  const isSaving =
    settingsFetcher.state === "submitting" &&
    settingsFetcher.formData?.get("_action") === "saveSettings";

  const isClearing =
    clearFetcher.state === "submitting" &&
    clearFetcher.formData?.get("_action") === "clearHistory";

  // Show current logs (cleared optimistically when clearFetcher submits)
  const displayLogs =
    clearFetcher.state !== "idle" ||
    clearFetcher.data?.action === "clearHistory"
      ? []
      : logs;

  // Validate email on blur / submit
  const validateEmail = (value) => {
    if (!value) {
      setEmailError("");
      return true;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      setEmailError("Please enter a valid email address.");
      return false;
    }
    setEmailError("");
    return true;
  };

  const handleSave = () => {
    if (!validateEmail(alertEmail)) return;
    settingsFetcher.submit(
      {
        _action: "saveSettings",
        alertEmail,
        emailEnabled: String(emailEnabled),
        globalThreshold,
      },
      { method: "post" },
    );
  };

  // ── Notification log table ──────────────────────────────────────────────

  const logRows = displayLogs.map((log) => [
    <BlockStack gap="0" key={log.id + "-product"}>
      <Text variant="bodyMd" fontWeight="semibold">
        {log.productTitle}
      </Text>
      <Text variant="bodySm" tone="subdued">
        SKU: {log.sku || "—"}
      </Text>
    </BlockStack>,
    <Badge tone={log.quantity === 0 ? "critical" : "warning"} key={log.id + "-qty"}>
      {log.quantity} units
    </Badge>,
    log.threshold,
    new Date(log.sentAt).toLocaleString(),
  ]);

  return (
    <Page
      title="Alert Settings"
      backAction={{ content: "Inventory Monitor", url: "/app" }}
    >
      <BlockStack gap="500">
        {/* Success / error banners */}
        {settingsFetcher.data?.success &&
          settingsFetcher.state === "idle" && (
            <Banner tone="success" title="Settings saved successfully." />
          )}
        {(settingsFetcher.data?.error || clearFetcher.data?.error) &&
          settingsFetcher.state === "idle" && (
            <Banner tone="critical">
              {settingsFetcher.data?.error || clearFetcher.data?.error}
            </Banner>
          )}

        <Layout>
          {/* ── Email notification settings ───────────────────────────────── */}
          <Layout.Section>
            <Card>
              <BlockStack gap="400">
                <BlockStack gap="100">
                  <Text variant="headingMd" as="h2">
                    Email Notifications
                  </Text>
                  <Text variant="bodySm" tone="subdued">
                    Configure where low-stock alert emails are sent. Emails are
                    delivered via Resend.
                  </Text>
                </BlockStack>
                <Divider />
                <FormLayout>
                  <Checkbox
                    label="Enable email alerts"
                    helpText="When enabled, an email is sent every time a product drops to or below its threshold."
                    checked={emailEnabled}
                    onChange={setEmailEnabled}
                  />
                  <TextField
                    label="Alert email address"
                    type="email"
                    value={alertEmail}
                    onChange={(value) => {
                      setAlertEmail(value);
                      if (emailError) validateEmail(value);
                    }}
                    onBlur={() => validateEmail(alertEmail)}
                    error={emailError}
                    placeholder="you@example.com"
                    autoComplete="email"
                    helpText="Low-stock notifications will be sent to this address."
                    disabled={!emailEnabled}
                  />
                  <TextField
                    label="Global alert threshold (units)"
                    type="number"
                    value={globalThreshold}
                    onChange={setGlobalThreshold}
                    min="0"
                    autoComplete="off"
                    helpText="Alert when any variant's stock drops to or below this quantity. Per-product overrides take precedence."
                  />
                </FormLayout>
                <InlineStack align="end">
                  <Button
                    variant="primary"
                    onClick={handleSave}
                    loading={isSaving}
                  >
                    Save Settings
                  </Button>
                </InlineStack>
              </BlockStack>
            </Card>
          </Layout.Section>

          {/* ── Notification history ──────────────────────────────────────── */}
          <Layout.Section>
            <Card padding="0">
              <Box padding="400">
                <InlineStack align="space-between" blockAlign="center">
                  <BlockStack gap="100">
                    <Text variant="headingMd" as="h2">
                      Notification History
                    </Text>
                    <Text variant="bodySm" tone="subdued">
                      Last 10 low-stock alerts that were sent.
                    </Text>
                  </BlockStack>
                  {displayLogs.length > 0 && (
                    <clearFetcher.Form method="post">
                      <input
                        type="hidden"
                        name="_action"
                        value="clearHistory"
                      />
                      <Button
                        submit
                        tone="critical"
                        variant="plain"
                        loading={isClearing}
                      >
                        Clear History
                      </Button>
                    </clearFetcher.Form>
                  )}
                </InlineStack>
              </Box>
              <Divider />

              {displayLogs.length === 0 ? (
                <Box padding="400">
                  <EmptyState
                    heading="No notifications sent yet"
                    image=""
                  >
                    <p>
                      Alerts will appear here once stock levels drop below your
                      configured thresholds.
                    </p>
                  </EmptyState>
                </Box>
              ) : (
                <DataTable
                  columnContentTypes={["text", "text", "numeric", "text"]}
                  headings={["Product / SKU", "Qty at Alert", "Threshold", "Sent At"]}
                  rows={logRows}
                />
              )}
            </Card>
          </Layout.Section>
        </Layout>
      </BlockStack>
    </Page>
  );
}
