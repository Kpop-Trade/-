import assert from "node:assert/strict";
import test from "node:test";
import { buildShipmentGroups, clickPostGroupContents, sameShipmentBuyer } from "../js/go-shipment-groups.mjs";
import { prepareClickPostRecipient } from "../js/clickpost-csv.mjs";

test("groups active orders by campaign and uid and excludes non-shippable orders", () => {
  const orders = [
    { id: "one", campaignId: "go-a", uid: "buyer", status: "confirmed", totalAmount: 100, items: [{ memberName: "ユナ", qty: 1 }] },
    { id: "two", campaignId: "go-a", uid: "buyer", status: "awaiting_payment", totalAmount: 200, items: [{ memberName: "ユナ", qty: 2 }] },
    { id: "other-campaign", campaignId: "go-b", uid: "buyer", status: "confirmed" },
    { id: "cancelled", campaignId: "go-a", uid: "buyer", status: "cancelled" },
    { id: "expired", campaignId: "go-a", uid: "buyer", status: "expired" },
    { id: "refund-pending", campaignId: "go-a", uid: "buyer", status: "refund_pending" },
    { id: "refunded", campaignId: "go-a", uid: "buyer", status: "refunded" }
  ];

  const groups = buildShipmentGroups(orders);
  assert.equal(groups.length, 2);
  const sameCampaign = groups.find((group) => group.campaignId === "go-a");
  assert.deepEqual(sameCampaign.orders.map((order) => order.id), ["one", "two"]);
  assert.equal(sameCampaign.totalQuantity, 3);
  assert.equal(sameCampaign.totalAmount, 300);
  assert.equal(sameCampaign.hasUnpaid, true);
});

test("groups by buyerKey before uid and excludes non-shippable buyerKey orders", () => {
  const orders = [
    { id: "one", campaignId: "go-a", buyerKey: "shared-buyer", uid: "buyer-one", status: "confirmed" },
    { id: "two", campaignId: "go-a", buyerKey: "shared-buyer", uid: "buyer-two", status: "reported" },
    { id: "other-buyer", campaignId: "go-a", buyerKey: "different-buyer", uid: "buyer-one", status: "confirmed" },
    { id: "cancelled", campaignId: "go-a", buyerKey: "shared-buyer", status: "cancelled" },
    { id: "expired", campaignId: "go-a", buyerKey: "shared-buyer", status: "expired" },
    { id: "refund-pending", campaignId: "go-a", buyerKey: "shared-buyer", status: "refund_pending" },
    { id: "refunded", campaignId: "go-a", buyerKey: "shared-buyer", status: "refunded" }
  ];

  const groups = buildShipmentGroups(orders);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.find((group) => group.orders.some((order) => order.id === "one")).orders.map((order) => order.id), ["one", "two"]);
  assert.deepEqual(groups.find((group) => group.orders.some((order) => order.id === "other-buyer")).orders.map((order) => order.id), ["other-buyer"]);
});

test("guest orders can match by normalized email and destination when names differ", () => {
  const orders = [
    { id: "one", campaignId: "official", buyerEmail: "buyer@example.com", status: "confirmed" },
    { id: "two", campaignId: "official", buyerEmail: "buyer@example.com", status: "confirmed" }
  ];
  const shipping = new Map([
    ["one", { name: "山田花子", zip: "123-4567", address1: "東京都千代田区", address2: "1-2" }],
    ["two", { name: "山田太郎", zip: "1234567", address1: "東京都千代田区", address2: "1-2" }]
  ]);
  assert.equal(buildShipmentGroups(orders, shipping)[0].orders.length, 2);
});

test("guest grouping normalizes email and name and flags differing addresses", () => {
  const orders = [
    { id: "one", campaignId: "official", buyerEmail: " BUYER@example.com ", status: "confirmed" },
    { id: "two", campaignId: "official", buyerEmail: "buyer@example.com", status: "confirmed" }
  ];
  const shipping = new Map([
    ["one", { name: "山田 花子", zip: "123-4567", address1: "東京都 千代田区", address2: "1-2" }],
    ["two", { name: "山田花子", zip: "1234567", address1: "東京都千代田区", address2: "9-9" }]
  ]);
  const [group] = buildShipmentGroups(orders, shipping);
  assert.equal(group.orders.length, 2);
  assert.equal(group.hasAddressChanges, true);
  assert.equal(group.latestOrder.id, "two");
});

test("persisted shipment groups stay stable and later orders form a separate package", () => {
  const orders = [
    { id: "sent-one", campaignId: "official", uid: "buyer", status: "shipped", shipmentGroupId: "shipment-sent-one", trackingNumber: "123456789012" },
    { id: "new-one", campaignId: "official", uid: "buyer", status: "confirmed" }
  ];
  const groups = buildShipmentGroups(orders);
  assert.equal(groups.length, 2);
  assert.equal(groups.find((group) => group.orders[0].id === "sent-one").id, "shipment-sent-one");
  assert.equal(groups.find((group) => group.orders[0].id === "new-one").hasExistingShipment, false);
});

test("legacy shipped orders without group ids do not block a later package", () => {
  const orders = [
    { id: "legacy-shipped", campaignId: "official", uid: "buyer", status: "shipped", trackingNumber: "123456789012" },
    { id: "new-paid", campaignId: "official", uid: "buyer", status: "confirmed" }
  ];
  const groups = buildShipmentGroups(orders);
  assert.equal(groups.length, 2);
  assert.equal(groups.find((group) => group.orders[0].id === "legacy-shipped").hasExistingShipment, true);
  assert.equal(groups.find((group) => group.orders[0].id === "new-paid").hasExistingShipment, false);
});

test("manual shipment groups take precedence over automatic buyer grouping across campaigns", () => {
  const orders = [
    { id: "auto-one", campaignId: "go-a", uid: "buyer", status: "confirmed", items: [{ qty: 1 }] },
    { id: "auto-two", campaignId: "go-a", uid: "buyer", status: "confirmed", items: [{ qty: 2 }] },
    { id: "manual-one", campaignId: "go-a", uid: "other", status: "confirmed", shipmentGroupId: "manual-shared", shipmentGroupManual: true, shipmentAddressOrderId: "manual-two", items: [{ qty: 3 }] },
    { id: "manual-two", campaignId: "go-b", uid: "someone-else", status: "confirmed", shipmentGroupId: "manual-shared", shipmentGroupManual: true, shipmentAddressOrderId: "manual-two", items: [{ qty: 4 }] }
  ];

  const groups = buildShipmentGroups(orders);
  const automatic = groups.find((group) => group.orders.some((order) => order.id === "auto-one"));
  const manual = groups.find((group) => group.id === "manual-shared");

  assert.deepEqual(automatic.orders.map((order) => order.id), ["auto-one", "auto-two"]);
  assert.deepEqual(manual.orders.map((order) => order.id), ["manual-one", "manual-two"]);
  assert.equal(manual.totalQuantity, 7);
  assert.equal(manual.addressOrder.id, "manual-two");
  assert.deepEqual([...manual.campaignIds].sort(), ["go-a", "go-b"]);
  assert.deepEqual(
    buildShipmentGroups(orders).find((group) => group.id === "manual-shared").orders.map((order) => order.id),
    ["manual-one", "manual-two"]
  );
});

test("manually split groups stay separate from automatic groups for the same buyer", () => {
  const orders = [
    { id: "one", campaignId: "official", uid: "buyer", status: "confirmed", shipmentGroupId: "manual-one", shipmentGroupManual: true },
    { id: "two", campaignId: "official", uid: "buyer", status: "confirmed", shipmentGroupId: "manual-two", shipmentGroupManual: true },
    { id: "three", campaignId: "official", uid: "buyer", status: "confirmed" }
  ];

  const groups = buildShipmentGroups(orders);

  assert.equal(groups.length, 3);
  assert.deepEqual(groups.filter((group) => group.isManual).map((group) => group.orders[0].id).sort(), ["one", "two"]);
  assert.equal(groups.filter((group) => group.isManual).length, 2);
});

test("manual shipment candidates prioritize the existing automatic buyer identity", () => {
  const orders = [
    { id: "same", campaignId: "official", uid: "buyer", status: "confirmed" },
    { id: "other", campaignId: "official", uid: "other", status: "confirmed" },
    { id: "other-campaign", campaignId: "go-a", uid: "buyer", status: "confirmed" }
  ];

  assert.equal(sameShipmentBuyer([orders[0]], [orders[1]]), false);
  assert.equal(sameShipmentBuyer([orders[0]], [orders[2]]), true);
  assert.equal(sameShipmentBuyer([orders[0]], [{ ...orders[0], id: "same-buyer" }]), true);
});

test("formats group contents within the ClickPost width and rejects oversized manual contents", () => {
  const contents = clickPostGroupContents(12, 4);
  const width = [...contents].reduce((sum, character) =>
    sum + (character.codePointAt(0) <= 0x7f ? 1 : 2), 0);
  assert.ok(width <= 30);
  assert.equal(prepareClickPostRecipient({
    name: "山田花子", zip: "1234567", address1: "東京都"
  }, "トレカを大量に詰め合わせています").error, "内容品は全角15文字（半角換算30文字）以内で入力してください");
});
