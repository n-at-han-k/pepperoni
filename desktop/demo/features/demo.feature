Feature: Demo

  Scenario: Greeting
    Given a user named "Ada"
    Then the greeting says "Hello, Ada"

  Scenario: Arithmetic
    When I add 2 and 3
    Then the result is 5

  Scenario: Failing arithmetic
    When I add 2 and 2
    Then the result is 5
