{
  description = "Staged pull request reviewer requests";

  inputs.formatter.url = "github:caido/formatter";

  outputs =
    { self, formatter, ... }:
    formatter.lib.forProject self;
}
