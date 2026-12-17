Various gherkin-related nonsense

![Pepperoni desktop showing tests running](res/desktop-screenshot.png)

```sh
nix run github:n-at-han-k/pepperoni#generate-feature -- path/to/spec.yaml
```

Input:

```yaml
features:
  - title: File manager
    description: |
      As a user
      I want to manage files
      So that I can do work
    usage:
      - I want to create a file
      - I want to delete a file
```

Output (`features/file-manager.feature`):

```gherkin
Feature: File manager
  As a user
  I want to manage files
  So that I can do work

  Scenario: I want to create a file
    When I ...
    Then ...

  Scenario: I want to delete a file
    When I ...
    Then ...
```
