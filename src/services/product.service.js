import axios from "axios";

const getProductUrl = () =>
  (process.env.PRODUCT_SERVICE_URL || "http://localhost:5001")
    .trim()
    .replace(/\/+$/, "");

export const fetchProduct = async (productId) => {
  if (!productId) throw new Error("productId is required");
  try {
    const res = await axios.get(`${getProductUrl()}/api/products/${productId}`, { timeout: 5000 });
    const product = res.data?.data ?? res.data;
    if (product) return product;
  } catch (err) {
    if (err.response && err.response.status === 404) {
      throw new Error(`Product ${productId} not found`);
    }
    if (err.response) {
      throw new Error(`Product service error (${err.response.status}) for ${productId}`);
    }
  }
  throw new Error("Product service is unavailable");
};

export const resolveItems = async (rawItems) => {
  const items = [];
  const warnings = { stock: [] };
  for (const raw of rawItems) {
    const quantity = parseInt(raw.quantity, 10);
    if (isNaN(quantity) || quantity <= 0) {
      throw new Error("Quantity must be a positive number for every item");
    }

    const product = await fetchProduct(raw.productId);
    const productId = product._id || raw.productId;

    const price =
      product.discountPrice != null ? Number(product.discountPrice) : Number(product.price);
    if (isNaN(price) || !(price >= 0)) {
      throw new Error(`Invalid price for product ${productId}`);
    }

    const name = product.name || raw.name || "Product";
    const image =
      product.images && product.images.length > 0
        ? product.images.map((img) => (typeof img === "object" ? img?.url : img))
        : Array.isArray(raw.image)
        ? raw.image
        : raw.image
        ? [raw.image]
        : [];

    const stock = product.stock != null ? Number(product.stock) : product.totalStock != null ? Number(product.totalStock) : null;
    if (stock != null && stock < quantity) {
      warnings.stock.push(`${name}: only ${stock} left`);
    }

    items.push({ productId, name, image, size: raw.size || null, quantity, price });
  }
  return { items, warnings };
};

export const computeTotals = (items, { couponDiscount = 0, shippingPrice = 0 } = {}) => {
  const itemsPrice = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const safeShipping = Number(shippingPrice) >= 0 ? Number(shippingPrice) : 0;
  let safeDiscount = Number(couponDiscount) >= 0 ? Number(couponDiscount) : 0;
  if (safeDiscount > itemsPrice) safeDiscount = itemsPrice;
  const totalAmount = itemsPrice + safeShipping - safeDiscount;
  return { itemsPrice, shippingPrice: safeShipping, couponDiscount: safeDiscount, totalAmount };
};

const callStockEndpoint = async (path, items) => {
  const res = await axios.post(`${getProductUrl()}/api/products/internal/${path}`, { items }, {
    headers: {
      "Content-Type": "application/json",
      "x-internal-token": (process.env.INTERNAL_API_SECRET || "").trim(),
    },
    timeout: 10000,
  });
  return res.data;
};

export const deductOrderStock = async (items) => {
  try {
    const data = await callStockEndpoint("stock/deduct", items);
    return { skipped: data?.skipped || [], resolved: data?.resolved || [] };
  } catch (err) {
    if (err.response) {
      const message = err.response.data?.error || err.response.data?.message;
      throw new Error(message || `Stock deduction failed (${err.response.status})`);
    }
    throw new Error("Stock deduction failed: product service unavailable");
  }
};

export const restoreOrderStock = async (items) => {
  try {
    const data = await callStockEndpoint("stock/restore", items);
    return { skipped: data?.skipped || [], restored: data?.restored || [] };
  } catch (err) {
    if (err.response) {
      const message = err.response.data?.error || err.response.data?.message;
      throw new Error(message || `Stock restore failed (${err.response.status})`);
    }
    throw new Error("Stock restore failed: product service unavailable");
  }
};
