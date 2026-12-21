import { normalizePostalCode } from "./clickpost-csv.mjs";

const EXCLUDED_STATUSES = new Set(["cancelled", "expired", "refund_pending", "refunded"]);

function normalizedName(value) {
  return String(value || "").normalize("NFKC").toLowerCase().replace(/\s+/g, "");
}

function normalizedAddress(shipping = {}) {
  return shipmentAddress(shipping);
}

function createdAtValue(order) {
  return order.createdAt?.toMillis?.()
    || (order.createdAt instanceof Date ? order.createdAt.getTime() : 0)
    || Number(order.createdAt?.seconds || 0) * 1000;
}

function shipmentBuyer(order, shipping) {
  const campaignId = String(order.campaignId || "");
  if (!campaignId) return null;
  if (order.buyerKey) return { campaignId, key: `${campaignId}|buyerKey|${String(order.buyerKey)}`, identity: String(order.buyerKey) };
  if (order.uid) return { campaignId, key: `${campaignId}|uid|${order.uid}`, identity: String(order.uid) };
  const email = String(order.buyerEmail || order.contact?.buyerEmail || "").normalize("NFKC").trim().toLowerCase();
  const name = normalizedName(shipping?.name);
  const address = normalizedAddress(shipping);
  return email && (name || address) ? { campaignId, email, name, address } : null;
}

function shipmentAddress(shipping) {
  return [normalizePostalCode(shipping?.zip) || String(shipping?.zip || ""), shipping?.address1, shipping?.address2]
    .map((value) => String(value || "").normalize("NFKC").toLowerCase()
      .replace(/[\s、,，]/g, "")
      .replace(/[‐‑‒–—−－]/g, "-"))
    .filter(Boolean)
    .join("|");
}

export function sameShipmentBuyer(leftOrders, rightOrders, shippingByOrderId = new Map()) {
  return leftOrders.some((left) => rightOrders.some((right) => {
    const leftBuyer = shipmentBuyer(left, shippingByOrderId.get(left.id) || {});
    const rightBuyer = shipmentBuyer(right, shippingByOrderId.get(right.id) || {});
    if (!leftBuyer || !rightBuyer) return false;
    if (leftBuyer.identity || rightBuyer.identity) {
      return !!leftBuyer.identity && leftBuyer.identity === rightBuyer.identity;
    }
    return leftBuyer.email === rightBuyer.email
      && ((leftBuyer.name && leftBuyer.name === rightBuyer.name)
        || (leftBuyer.address && leftBuyer.address === rightBuyer.address));
  }));
}

function compactShipmentId(orders) {
  const source = orders.map((order) => String(order.id)).sort().join("|");
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (let index = 0; index < source.length; index += 1) {
    const code = source.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193);
    second = Math.imul(second ^ code, 0x85ebca6b);
  }
  const hex = (value) => (value >>> 0).toString(16).padStart(8, "0");
  return `shipment-${orders.length}-${hex(first)}${hex(second)}`;
}

export function isShipmentExcluded(order) {
  return EXCLUDED_STATUSES.has(order?.status);
}

export function buildShipmentGroups(orders, shippingByOrderId = new Map()) {
  const automaticGroups = [];
  const keyedGroups = new Map();
  const manualGroups = new Map();
  for (const order of orders) {
    if (isShipmentExcluded(order)) continue;
    if (order.shipmentGroupManual === true) {
      const manualGroupId = String(order.shipmentGroupId || `manual-order-${order.id}`);
      let group = manualGroups.get(manualGroupId);
      if (!group) {
        group = {
          key: `manual|${manualGroupId}`,
          manualGroupId,
          manual: true,
          campaignId: String(order.campaignId || ""),
          orders: []
        };
        manualGroups.set(manualGroupId, group);
      }
      group.orders.push(order);
      continue;
    }

    const shipping = shippingByOrderId.get(order.id) || {};
    const buyer = shipmentBuyer(order, shipping);
    let group;
    if (buyer?.key) {
      group = keyedGroups.get(buyer.key);
      if (!group) {
        group = { key: buyer.key, campaignId: buyer.campaignId, orders: [] };
        keyedGroups.set(buyer.key, group);
        automaticGroups.push(group);
      }
    } else if (buyer) {
      group = automaticGroups.find((candidate) =>
        candidate.campaignId === buyer.campaignId
        && candidate.email === buyer.email
        && ((buyer.name && candidate.names.has(buyer.name)) || (buyer.address && candidate.destinations.has(buyer.address)))
      );
      if (!group) {
        group = { key: `${buyer.campaignId}|guest|${buyer.email}`, campaignId: buyer.campaignId, email: buyer.email, names: new Set(), destinations: new Set(), orders: [] };
        automaticGroups.push(group);
      }
      if (buyer.name) group.names.add(buyer.name);
      if (buyer.address) group.destinations.add(buyer.address);
    } else {
      group = { key: `${order.campaignId || ""}|order|${order.id}`, campaignId: String(order.campaignId || ""), orders: [] };
      automaticGroups.push(group);
    }
    group.orders.push(order);
  }

  const packageGroups = [...automaticGroups, ...manualGroups.values()].flatMap((group) => {
    if (group.manual) return [group];
    const packages = new Map();
    group.orders.forEach((order) => {
      const packageKey = order.shipmentGroupId
        ? `shipment|${order.shipmentGroupId}`
        : (order.trackingNumber || order.shippingLabelCreatedAt)
          ? `legacy|${group.key}`
          : "unassigned";
      if (!packages.has(packageKey)) packages.set(packageKey, { ...group, orders: [] });
      packages.get(packageKey).orders.push(order);
    });
    return [...packages.values()];
  });

  return packageGroups.map((group) => {
    group.orders.sort((a, b) => createdAtValue(a) - createdAtValue(b) || String(a.id).localeCompare(String(b.id)));
    group.id = group.manualGroupId
      || group.orders.find((order) => order.shipmentGroupId)?.shipmentGroupId
      || compactShipmentId(group.orders);
    group.isManual = !!group.manual;
    group.latestOrder = group.orders[group.orders.length - 1];
    const addressOrderId = group.orders.find((order) =>
      order.shipmentAddressOrderId
      && group.orders.some((candidate) => candidate.id === order.shipmentAddressOrderId))?.shipmentAddressOrderId;
    group.addressOrder = group.orders.find((order) => order.id === addressOrderId) || group.latestOrder;
    group.campaignIds = new Set(group.orders.map((order) => String(order.campaignId || "")).filter(Boolean));
    group.totalAmount = group.orders.reduce((total, order) => total + (Number(order.totalAmount) || 0), 0);
    group.totalQuantity = group.orders.reduce((total, order) =>
      total + (order.items || []).reduce((itemTotal, item) => itemTotal + (Number(item.qty) || 0), 0), 0);
    group.items = group.orders.reduce((totals, order) => {
      for (const item of order.items || []) {
        const name = String(item.memberName || "");
        totals.set(name, (totals.get(name) || 0) + (Number(item.qty) || 0));
      }
      return totals;
    }, new Map());
    group.hasUnpaid = group.orders.some((order) => ["pending", "awaiting_payment", "reported"].includes(order.status));
    group.addresses = new Set(group.orders
      .map((order) => normalizedAddress(shippingByOrderId.get(order.id)))
      .filter(Boolean));
    group.hasAddressChanges = group.addresses.size > 1;
    group.hasTracking = group.orders.some((order) => order.trackingNumber);
    group.hasExistingShipment = group.orders.some((order) => order.trackingNumber || order.shippingLabelCreatedAt);
    return group;
  }).sort((a, b) => createdAtValue(b.latestOrder) - createdAtValue(a.latestOrder));
}

export function clickPostGroupContents(totalQuantity, orderCount) {
  const quantity = Math.max(0, Math.floor(Number(totalQuantity) || 0));
  const count = Math.max(0, Math.floor(Number(orderCount) || 0));
  const options = [`トレカ 計${quantity}枚(${count}件)`, `トレカ 計${quantity}枚`, "トレカ"];
  return options.find((value) => [...value].reduce((width, character) =>
    width + (character.codePointAt(0) <= 0x7f || (character.codePointAt(0) >= 0xff61 && character.codePointAt(0) <= 0xff9f) ? 1 : 2), 0) <= 30);
}
