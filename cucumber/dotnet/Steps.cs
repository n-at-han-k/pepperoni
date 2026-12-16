using Reqnroll;

namespace Pepperoni.Cucumber;

[Binding]
public class Steps
{
    [When("I ...")]
    public void WhenI() {}

    [Then("...")]
    public void Then() {}
}
