package io.github.n_at_han_k.pepperoni

import io.cucumber.java.PendingException
import io.cucumber.scala.{EN, ScalaDsl}

class Steps extends ScalaDsl with EN {
  When("I ...") { () =>
    throw new PendingException()
  }

  Then("...") { () =>
    throw new PendingException()
  }
}
