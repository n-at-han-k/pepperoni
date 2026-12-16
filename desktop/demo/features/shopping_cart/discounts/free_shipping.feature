Feature: Free shipping discount

  Scenario: Free shipping is offered below the 20 minimum (expected to fail)
    Given a shopping cart containing a "book" priced at 12
    Then the cart should qualify for free shipping
