package io.github.n_at_han_k.pepperoni;

import io.cucumber.java.PendingException;
import io.cucumber.java.en.Then;
import io.cucumber.java.en.When;

public class Steps {
  @When("I ...")
  public void whenI() {
    throw new PendingException();
  }

  @Then("...")
  public void then() {
    throw new PendingException();
  }
}
