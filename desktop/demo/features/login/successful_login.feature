Feature: Login

  Scenario: Successful login with the correct password
    Given a registered user "ada@example.com" with password "secret"
    When the user logs in with password "secret"
    Then the login result should be "Welcome, Ada"
