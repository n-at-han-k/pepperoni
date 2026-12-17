defmodule PepperoniCucumber.MixProject do
  use Mix.Project

  def project do
    [
      app: :pepperoni_cucumber,
      version: "0.1.0",
      elixir: "~> 1.15",
      preferred_cli_env: ["white_bread.run": :test],
      deps: deps()
    ]
  end

  defp deps do
    [
      {:white_bread, "~> 4.5.0", only: [:dev, :test]},
      {:gherkin, "1.4.0", override: true}
    ]
  end
end
