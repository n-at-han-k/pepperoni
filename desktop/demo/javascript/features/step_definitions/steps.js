const assert = require("node:assert/strict");
const { Given, When, Then } = require("@cucumber/cucumber");

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

Given(
  "a registered user {string} with password {string}",
  async function (email, password) {
    await delay(1000);
    this.users = { [email]: password };
    this.email = email;
  },
);

When("the user logs in with password {string}", async function (password) {
  await delay(1000);
  const correct = this.users?.[this.email] === password;
  this.loginResult = correct ? "Welcome, Ada" : "Invalid password";
});

Then("the login result should be {string}", async function (expected) {
  await delay(1000);
  assert.equal(this.loginResult, expected);
});

Given(
  "a shopping cart containing a {string} priced at {int}",
  async function (_item, price) {
    await delay(1000);
    this.cartTotal = price;
  },
);

Given(
  "a shopping cart containing a {string} priced at {int} and a {string} priced at {int}",
  async function (_item1, price1, _item2, price2) {
    await delay(1000);
    this.cartTotal = price1 + price2;
  },
);

Then("the cart total should be {int}", async function (expected) {
  await delay(1000);
  assert.equal(this.cartTotal, expected);
});

Then("the cart should qualify for free shipping", async function () {
  await delay(1000);
  const minimum = 20;
  assert.ok(
    this.cartTotal >= minimum,
    `cart total of ${this.cartTotal} is below the ${minimum} free-shipping minimum`,
  );
});
