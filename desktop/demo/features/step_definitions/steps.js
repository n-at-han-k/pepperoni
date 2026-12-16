const assert = require("node:assert/strict");
const { Given, When, Then } = require("@cucumber/cucumber");

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

Given("a user named {string}", async function (name) {
  await delay(1000);
  this.greeting = `Hello, ${name}`;
});

Then("the greeting says {string}", async function (expected) {
  await delay(1000);
  assert.equal(this.greeting, expected);
});

When("I add {int} and {int}", async function (a, b) {
  await delay(1000);
  this.sum = a + b;
});

Then("the result is {int}", async function (expected) {
  await delay(1000);
  assert.equal(this.sum, expected);
});
