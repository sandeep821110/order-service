import axios from "axios";

const PRODUCT_URL = (process.env.PRODUCT_SERVICE_URL || "http://localhost:4001")
  .trim()
  .replace(/\/+$/, "");

export const fetchProduct = async (productId) => {
  if (!productId) throw new Error("productId is required");
  try {
    const res = await axios.get(`${PRODUCT_URL}/api/products/${productId}`, { timeout: 5000 });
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
    let name = raw.name;
    let image = Array.isArray(raw.image) ? raw.image : raw.image ? [raw.image] : [];
    let price = Number(raw.price);
    let productId = raw.productId;

    try {
      const product = await fetchProduct(productId);
      productId = product._id || productId;
      if (product.name) name = product.name;
      if (product.images && product.images.length > 0) {
        image = product.images.map((img) => (typeof img === "object" ? img?.url : img));
      }
      if (product.discountPrice != null) price = Number(product.discountPrice);
      if (product.stock != null && Number(product.stock) < quantity) {
        warnings.stock.push(`${name}: only ${product.stock} left`);
      }
    } catch (err) {
      if (name == null && price == null) throw err;
      warnings.stock.push(`${name || productId}: could not verify price`);
    }

    if (isNaN(price) || !(price >= 0)) {
      throw new Error(`Invalid price for item ${name || productId}`);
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
