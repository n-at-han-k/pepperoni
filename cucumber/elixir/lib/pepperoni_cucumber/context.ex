defmodule PepperoniCucumber.Context do
  use WhiteBread.Context

  when_ "I ...", fn state ->
    {:ok, state}
  end

  then_ "...", fn state ->
    {:ok, state}
  end
end
