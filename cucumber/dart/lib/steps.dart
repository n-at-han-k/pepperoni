import "package:gherkin/gherkin.dart";

StepDefinitionGeneric whenI() {
  return when("I ...", (context) async {
    throw UnimplementedError();
  });
}

StepDefinitionGeneric then_() {
  return then("...", (context) async {
    throw UnimplementedError();
  });
}
