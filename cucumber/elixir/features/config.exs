defmodule PepperoniCucumber.Config do
  use WhiteBread.SuiteConfiguration

  suite name: "Default",
        context: PepperoniCucumber.Context,
        feature_paths: ["features/"]
end
