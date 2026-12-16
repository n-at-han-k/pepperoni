using Reqnroll;

namespace Pepperoni.Cucumber;

[Binding]
public class Steps
{
    [When("I ...")]
    public void WhenI()
    {
        throw new PendingStepException();
    }

    [Then("...")]
    public void Then()
    {
        throw new PendingStepException();
    }
}
