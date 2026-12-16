defmodule PepperoniCucumber.Context do
  use WhiteBread.Context

  when_ "I ...", fn _state ->
    raise "not implemented"
  end

  then_ "...", fn _state ->
    raise "not implemented"
  end
end
