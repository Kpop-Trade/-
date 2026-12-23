import assert from "node:assert/strict";
import test from "node:test";
import { calculateBundleShippingFee, calculateShippingFee } from "../js/go-shipping-fee.mjs";

test("calculates regular shipping in five-card tiers", () => {
  assert.equal(calculateShippingFee(0), 0);
  assert.equal(calculateShippingFee(1), 250);
  assert.equal(calculateShippingFee(5), 250);
  assert.equal(calculateShippingFee(6), 500);
  assert.equal(calculateShippingFee(11), 750);
});

test("charges only the unpaid difference for bundled orders", () => {
  assert.equal(calculateBundleShippingFee(3, 2, 250), 0);
  assert.equal(calculateBundleShippingFee(3, 3, 250), 250);
  assert.equal(calculateBundleShippingFee(5, 1, 250), 250);
  assert.equal(calculateBundleShippingFee(3, 2, 0), 250);
});
