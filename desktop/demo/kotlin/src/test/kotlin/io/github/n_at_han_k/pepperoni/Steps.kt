package io.github.n_at_han_k.pepperoni

import io.cucumber.java.PendingException
import io.cucumber.java.en.Then
import io.cucumber.java.en.When

class Steps {
    @When("I ...")
    fun whenI() {
        throw PendingException()
    }

    @Then("...")
    fun then_() {
        throw PendingException()
    }
}
