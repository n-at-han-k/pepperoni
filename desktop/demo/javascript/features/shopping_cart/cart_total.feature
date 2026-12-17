Feature: Shopping cart total

  Scenario: Cart total for two items
    Given a shopping cart containing a "book" priced at 12 and a "pen" priced at 3
    Then the cart total should be 15
