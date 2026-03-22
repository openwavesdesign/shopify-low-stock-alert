import { json } from "@remix-run/node";
import { useLoaderData, useFetcher } from "@remix-run/react";
import { useState, useMemo, useCallback } from "react";
import {
  Page,
  Layout,
  Card,
  DataTable,
  Badge,
  Banner,
  Filters,
  ChoiceList,
  TextField,
  EmptyState,
  Spinner,
  Thumbnail,
  InlineStack,
  BlockStack,
  Box,
  Button,
  Text,
  Modal,
  Divider,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { fetchAllProducts } from "../utils/inventory.server";

// ─── Helpers ────────────────────────────────────────────────────────────────

function getStatus(quantity, threshold) {
  if (quantity <= 0) return "out_of_stock";
  if (quantity <= Math.floor(threshold * 0.3)) return "critical";
  return "low";
}

function StatusBadge({ status }) {
  if (status === "out_of_stock")
    return <Badge tone="critical">Out of Stock</Badge>;
  if (status === "critical") return <Badge tone="critical">Critical</Badge>;
  return <Badge tone="warning">Low Stock</Badge>;
}

function StatCard({ title, value, accentColor }) {
  return (
    <div
      style={{
        borderTop: `4px solid ${accentColor}`,
        borderRadius: "var(--p-border-radius-300)",
        overflow: "hidden",
        flex: 1,
        minWidth: 0,
      }}
    >
      <Card padding="400">
        <BlockStack gap="100">
          <Text variant="heading2xl" as="p">
            {value}
          </Text>
          <Text variant="bodySm" tone="subdued">
            {title}
          </Text>
        </BlockStack>
      </Card>
    </div>
  );
}

// ─── Loader ─────────────────────────────────────────────────────────────────

export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;

  // Load or create alert settings
  let settings = await db.alertSettings.findUnique({ where: { shop } });
  if (!settings) {
    settings = await db.alertSettings.create({
      data: { shop },
    });
  }

  // Fetch all products with inventory (up to 250)
  const allProducts = await fetchAllProducts(admin.graphql);

  // Load all per-product overrides for this shop in one query
  const overrides = await db.productOverride.findMany({ where: { shop } });
  const overrideMap = new Map(overrides.map((o) => [o.productId, o.threshold]));

  // Build flat variant rows — only those at or below their threshold
  const alertItems = [];
  let totalVariants = 0;

  for (const product of allProducts) {
    const threshold =
      overrideMap.get(product.id) ?? settings.globalThreshold;

    for (const variant of product.variants) {
      totalVariants++;
      if (variant.inventoryQuantity <= threshold) {
        alertItems.push({
          productId: product.id,
          productTitle: product.title,
          vendor: product.vendor,
          imageUrl: product.imageUrl,
          variantId: variant.id,
          sku: variant.sku,
          displayName: variant.displayName,
          quantity: variant.inventoryQuantity,
          threshold,
          status: getStatus(variant.inventoryQuantity, threshold),
        });
      }
    }
  }

  // Stats
  const stats = {
    outOfStock: alertItems.filter((i) => i.status === "out_of_stock").length,
    criticalLow: alertItems.filter((i) => i.status === "critical").length,
    lowStock: alertItems.filter((i) => i.status === "low").length,
    totalMonitored: totalVariants,
  };

  return json({ alertItems, stats, settings });
};

// ─── Action ─────────────────────────────────────────────────────────────────

export const action = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const formData = await request.formData();
  const actionType = formData.get("_action");

  if (actionType === "saveGlobalThreshold") {
    const raw = formData.get("globalThreshold");
    const globalThreshold = parseInt(raw, 10);
    if (isNaN(globalThreshold) || globalThreshold < 0) {
      return json({ error: "Invalid threshold value" }, { status: 400 });
    }
    await db.alertSettings.upsert({
      where: { shop },
      create: { shop, globalThreshold },
      update: { globalThreshold },
    });
    return json({ success: true, action: "saveGlobalThreshold" });
  }

  if (actionType === "saveProductOverride") {
    const productId = formData.get("productId");
    const raw = formData.get("threshold");
    const threshold = parseInt(raw, 10);
    if (!productId || isNaN(threshold) || threshold < 0) {
      return json({ error: "Invalid override data" }, { status: 400 });
    }
    await db.productOverride.upsert({
      where: { shop_productId: { shop, productId } },
      create: { shop, productId, threshold },
      update: { threshold },
    });
    return json({ success: true, action: "saveProductOverride" });
  }

  return json({ error: "Unknown action" }, { status: 400 });
};

// ─── Component ──────────────────────────────────────────────────────────────

export default function Index() {
  const { alertItems, stats, settings } = useLoaderData();
  const thresholdFetcher = useFetcher();
  const overrideFetcher = useFetcher();

  // Global threshold form state
  const [globalThreshold, setGlobalThreshold] = useState(
    String(settings.globalThreshold),
  );

  // Banner dismiss state
  const [bannerDismissed, setBannerDismissed] = useState(false);

  // Filter / sort state
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState(null); // null | ["out_of_stock"|"critical"|"low"]
  const [sortDirection, setSortDirection] = useState("ascending");

  // Edit override modal state
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editItem, setEditItem] = useState(null);
  const [editThreshold, setEditThreshold] = useState("");

  const isSavingThreshold =
    thresholdFetcher.state === "submitting" &&
    thresholdFetcher.formData?.get("_action") === "saveGlobalThreshold";

  // ── Filtering & sorting ───────────────────────────────────────────────────

  const filteredItems = useMemo(() => {
    let items = [...alertItems];

    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      items = items.filter(
        (item) =>
          item.productTitle.toLowerCase().includes(q) ||
          item.sku.toLowerCase().includes(q) ||
          item.vendor.toLowerCase().includes(q),
      );
    }

    if (statusFilter && statusFilter.length > 0 && statusFilter[0] !== "all") {
      items = items.filter((item) => statusFilter.includes(item.status));
    }

    items.sort((a, b) => {
      const diff = a.quantity - b.quantity;
      return sortDirection === "ascending" ? diff : -diff;
    });

    return items;
  }, [alertItems, searchQuery, statusFilter, sortDirection]);

  // ── Polaris Filters config ────────────────────────────────────────────────

  const handleStatusFilterChange = useCallback(
    (value) => setStatusFilter(value),
    [],
  );
  const handleStatusFilterRemove = useCallback(() => setStatusFilter(null), []);
  const handleQueryValueRemove = useCallback(() => setSearchQuery(""), []);
  const handleClearAll = useCallback(() => {
    setSearchQuery("");
    setStatusFilter(null);
  }, []);

  const filters = [
    {
      key: "status",
      label: "Status",
      filter: (
        <ChoiceList
          title="Status"
          titleHidden
          choices={[
            { label: "Out of Stock", value: "out_of_stock" },
            { label: "Critical", value: "critical" },
            { label: "Low Stock", value: "low" },
          ]}
          selected={statusFilter || []}
          onChange={handleStatusFilterChange}
          allowMultiple
        />
      ),
      shortcut: true,
    },
  ];

  const appliedFilters = [];
  if (statusFilter && statusFilter.length > 0) {
    const labelMap = {
      out_of_stock: "Out of Stock",
      critical: "Critical",
      low: "Low Stock",
    };
    appliedFilters.push({
      key: "status",
      label: `Status: ${statusFilter.map((v) => labelMap[v] || v).join(", ")}`,
      onRemove: handleStatusFilterRemove,
    });
  }

  // ── Edit modal handlers ───────────────────────────────────────────────────

  const handleEditClick = useCallback((item) => {
    setEditItem(item);
    setEditThreshold(String(item.threshold));
    setEditModalOpen(true);
  }, []);

  const handleEditSave = useCallback(() => {
    if (!editItem) return;
    overrideFetcher.submit(
      {
        _action: "saveProductOverride",
        productId: editItem.productId,
        threshold: editThreshold,
      },
      { method: "post" },
    );
    setEditModalOpen(false);
  }, [editItem, editThreshold, overrideFetcher]);

  // ── DataTable rows ────────────────────────────────────────────────────────

  const rows = filteredItems.map((item) => [
    // Product name + image
    <InlineStack gap="300" blockAlign="center" key={item.variantId + "-product"}>
      {item.imageUrl ? (
        <Thumbnail
          source={item.imageUrl}
          alt={item.productTitle}
          size="small"
        />
      ) : (
        <div
          style={{
            width: 40,
            height: 40,
            background: "var(--p-color-bg-surface-secondary)",
            borderRadius: "var(--p-border-radius-200)",
            flexShrink: 0,
          }}
        />
      )}
      <BlockStack gap="0">
        <Text variant="bodyMd" fontWeight="semibold" as="span">
          {item.productTitle}
        </Text>
        {item.displayName !== item.productTitle && (
          <Text variant="bodySm" tone="subdued" as="span">
            {item.displayName}
          </Text>
        )}
      </BlockStack>
    </InlineStack>,

    // SKU
    item.sku || <Text tone="subdued">—</Text>,

    // Vendor
    item.vendor || <Text tone="subdued">—</Text>,

    // Stock quantity
    <Text
      key={item.variantId + "-qty"}
      fontWeight="semibold"
      tone={item.quantity <= 0 ? "critical" : "caution"}
    >
      {item.quantity}
    </Text>,

    // Threshold
    item.threshold,

    // Status badge
    <StatusBadge key={item.variantId + "-status"} status={item.status} />,

    // Edit button
    <Button
      key={item.variantId + "-edit"}
      size="slim"
      onClick={() => handleEditClick(item)}
    >
      Edit
    </Button>,
  ]);

  const hasOutOfStock = stats.outOfStock > 0;

  return (
    <Page
      title="Inventory Monitor"
      secondaryActions={[
        {
          content: "Sync Now",
          onAction: () => window.location.reload(),
        },
      ]}
      primaryAction={{
        content: "Alert Settings",
        url: "/app/settings",
      }}
    >
      <BlockStack gap="500">
        {/* Out-of-stock warning banner */}
        {hasOutOfStock && !bannerDismissed && (
          <Banner
            title={`${stats.outOfStock} product variant${stats.outOfStock !== 1 ? "s are" : " is"} completely out of stock`}
            tone="critical"
            onDismiss={() => setBannerDismissed(true)}
          >
            <p>
              Review the list below and restock immediately to avoid lost sales.
            </p>
          </Banner>
        )}

        {/* Stat cards row */}
        <Layout>
          <Layout.Section>
            <div style={{ display: "flex", gap: "16px", flexWrap: "wrap" }}>
              <StatCard
                title="Out of Stock"
                value={stats.outOfStock}
                accentColor="#D72C0D"
              />
              <StatCard
                title="Critical Low"
                value={stats.criticalLow}
                accentColor="#FFC453"
              />
              <StatCard
                title="Low Stock"
                value={stats.lowStock}
                accentColor="#FFB84B"
              />
              <StatCard
                title="Total Monitored"
                value={stats.totalMonitored}
                accentColor="#008060"
              />
            </div>
          </Layout.Section>
        </Layout>

        <Layout>
          <Layout.Section>
            {/* Global threshold card */}
            <Card>
              <BlockStack gap="400">
                <BlockStack gap="100">
                  <Text variant="headingMd" as="h2">
                    Global Alert Threshold
                  </Text>
                  <Text variant="bodySm" tone="subdued">
                    Alert when any product variant drops to or below this
                    quantity. Override per-product below.
                  </Text>
                </BlockStack>
                <thresholdFetcher.Form method="post">
                  <input
                    type="hidden"
                    name="_action"
                    value="saveGlobalThreshold"
                  />
                  <InlineStack gap="300" blockAlign="end">
                    <div style={{ width: 200 }}>
                      <TextField
                        label="Default threshold (units)"
                        name="globalThreshold"
                        type="number"
                        value={globalThreshold}
                        onChange={setGlobalThreshold}
                        min="0"
                        autoComplete="off"
                      />
                    </div>
                    <Button
                      submit
                      variant="primary"
                      loading={isSavingThreshold}
                    >
                      Save
                    </Button>
                  </InlineStack>
                </thresholdFetcher.Form>
                {thresholdFetcher.data?.success &&
                  thresholdFetcher.state === "idle" && (
                    <Banner tone="success">
                      Global threshold saved successfully.
                    </Banner>
                  )}
                {thresholdFetcher.data?.error &&
                  thresholdFetcher.state === "idle" && (
                    <Banner tone="critical">
                      {thresholdFetcher.data.error}
                    </Banner>
                  )}
              </BlockStack>
            </Card>
          </Layout.Section>
        </Layout>

        {/* Products DataTable */}
        <Layout>
          <Layout.Section>
            <Card padding="0">
              <Box padding="400">
                <BlockStack gap="200">
                  <Text variant="headingMd" as="h2">
                    Low Stock Products
                  </Text>
                  <Text variant="bodySm" tone="subdued">
                    Showing {filteredItems.length} of {alertItems.length} items
                    at or below threshold
                  </Text>
                </BlockStack>
              </Box>
              <Divider />
              <Box padding="400">
                <Filters
                  queryValue={searchQuery}
                  queryPlaceholder="Search by title, SKU, or vendor…"
                  filters={filters}
                  appliedFilters={appliedFilters}
                  onQueryChange={setSearchQuery}
                  onQueryClear={handleQueryValueRemove}
                  onClearAll={handleClearAll}
                />
              </Box>

              {alertItems.length === 0 ? (
                <Box padding="400">
                  <EmptyState
                    heading="All stock levels are healthy"
                    image="https://cdn.shopify.com/s/files/1/0262/4071/2726/files/emptystate-files.png"
                  >
                    <p>
                      No products are currently at or below your alert
                      threshold.
                    </p>
                  </EmptyState>
                </Box>
              ) : filteredItems.length === 0 ? (
                <Box padding="400">
                  <EmptyState heading="No results match your filters" image="">
                    <p>Try adjusting your search or filter criteria.</p>
                  </EmptyState>
                </Box>
              ) : (
                <DataTable
                  columnContentTypes={[
                    "text",
                    "text",
                    "text",
                    "numeric",
                    "numeric",
                    "text",
                    "text",
                  ]}
                  headings={[
                    "Product",
                    "SKU",
                    "Vendor",
                    "Stock Qty",
                    "Threshold",
                    "Status",
                    "Actions",
                  ]}
                  rows={rows}
                  sortable={[false, false, false, true, false, false, false]}
                  defaultSortDirection="ascending"
                  initialSortColumnIndex={3}
                  onSort={(_colIndex, direction) =>
                    setSortDirection(direction)
                  }
                  footerContent={
                    filteredItems.length > 0
                      ? `Showing ${filteredItems.length} variant${filteredItems.length !== 1 ? "s" : ""}`
                      : undefined
                  }
                />
              )}
            </Card>
          </Layout.Section>
        </Layout>
      </BlockStack>

      {/* Per-product threshold override modal */}
      <Modal
        open={editModalOpen}
        onClose={() => setEditModalOpen(false)}
        title={
          editItem
            ? `Override threshold — ${editItem.productTitle}`
            : "Edit Threshold"
        }
        primaryAction={{
          content: "Save Override",
          onAction: handleEditSave,
          loading: overrideFetcher.state === "submitting",
        }}
        secondaryActions={[
          { content: "Cancel", onAction: () => setEditModalOpen(false) },
        ]}
      >
        <Modal.Section>
          <BlockStack gap="300">
            {editItem && (
              <Text tone="subdued" variant="bodySm">
                Set a custom alert threshold for{" "}
                <strong>{editItem.productTitle}</strong>. Leave as-is to use the
                global threshold ({settings.globalThreshold} units).
              </Text>
            )}
            <TextField
              label="Custom threshold (units)"
              type="number"
              value={editThreshold}
              onChange={setEditThreshold}
              min="0"
              autoComplete="off"
              helpText="Alert will trigger when stock reaches or drops below this number."
            />
          </BlockStack>
        </Modal.Section>
      </Modal>
    </Page>
  );
}
