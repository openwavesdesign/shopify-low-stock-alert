/**
 * GraphQL query to fetch products with inventory data.
 * Supports cursor-based pagination (up to 250 products).
 */
export const GET_PRODUCTS_WITH_INVENTORY = `#graphql
  query GetProductsWithInventory($first: Int!, $after: String) {
    products(first: $first, after: $after) {
      pageInfo {
        hasNextPage
        endCursor
      }
      edges {
        node {
          id
          title
          vendor
          productType
          featuredImage {
            url
          }
          variants(first: 50) {
            edges {
              node {
                id
                sku
                displayName
                inventoryQuantity
                inventoryItem {
                  id
                }
              }
            }
          }
        }
      }
    }
  }
`;

/**
 * GraphQL query to find a product variant given an inventory item ID.
 * Used by the webhook handler to map inventory_item_id → product.
 */
export const GET_VARIANT_BY_INVENTORY_ITEM = `#graphql
  query GetVariantByInventoryItem($id: ID!) {
    inventoryItem(id: $id) {
      id
      variant {
        id
        sku
        displayName
        product {
          id
          title
        }
      }
    }
  }
`;

/**
 * Transforms raw GraphQL product edges into clean JS objects.
 * @param {Array} edges - GraphQL edges array from products query
 * @returns {Array} Clean product objects
 */
export function transformProducts(edges) {
  return edges.map(({ node: product }) => ({
    id: product.id,
    title: product.title,
    vendor: product.vendor || "",
    productType: product.productType || "",
    imageUrl: product.featuredImage?.url || null,
    variants: product.variants.edges.map(({ node: variant }) => ({
      id: variant.id,
      sku: variant.sku || "",
      displayName: variant.displayName || product.title,
      inventoryQuantity: variant.inventoryQuantity ?? 0,
      inventoryItemId: variant.inventoryItem?.id || null,
    })),
  }));
}

/**
 * Fetches all products with inventory, paginating up to 250 total products.
 * @param {Function} graphql - The authenticated graphql function from authenticate.admin
 * @returns {Array} All product objects
 */
export async function fetchAllProducts(graphql) {
  const allProducts = [];
  let hasNextPage = true;
  let cursor = null;

  while (hasNextPage && allProducts.length < 250) {
    const remaining = 250 - allProducts.length;
    const pageSize = Math.min(50, remaining);

    const response = await graphql(GET_PRODUCTS_WITH_INVENTORY, {
      variables: { first: pageSize, after: cursor },
    });

    const { data } = await response.json();

    if (!data?.products) break;

    const transformed = transformProducts(data.products.edges);
    allProducts.push(...transformed);

    hasNextPage = data.products.pageInfo.hasNextPage;
    cursor = data.products.pageInfo.endCursor;
  }

  return allProducts;
}
