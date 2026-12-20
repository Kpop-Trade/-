const test = require("node:test");
const assert = require("node:assert/strict");
const { buildGoShippingEmail } = require("../functions/go-shipping-email");

test("builds one shipment email with all order codes and aggregated member quantities", () => {
  const message = buildGoShippingEmail([
    { id: "order-a", orderCode: "GO-A", items: [{ memberName: "ユナ", qty: 1 }] },
    { id: "order-b", orderCode: "GO-B", items: [{ memberName: "ユナ", qty: 2 }, { memberName: "ミナ", qty: 1 }] }
  ], "123456789012");

  assert.match(message.subject, /2件同梱/);
  assert.match(message.text, /#GO-A、#GO-B/);
  assert.match(message.text, /ユナ × 3/);
  assert.match(message.text, /ミナ × 1/);
  assert.match(message.text, /追跡番号: 123456789012/);
  assert.match(message.html, /requestNo1=123456789012/);
  assert.match(message.html, /#GO-A/);
  assert.match(message.html, /#GO-B/);
});

test("escapes order and member data in the shipment email HTML", () => {
  const message = buildGoShippingEmail([
    { id: "order-a", orderCode: "<GO-A>", items: [{ memberName: "<img src=x>", qty: 1 }] }
  ], "123456789012");

  assert.match(message.html, /&lt;GO-A&gt;/);
  assert.match(message.html, /&lt;img src=x&gt;/);
  assert.doesNotMatch(message.html, /<img src=x>/);
});
